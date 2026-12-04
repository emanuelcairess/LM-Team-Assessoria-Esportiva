/**
 * ==============================================================================
 * SUÍTE DE TESTES DAS ROTAS LGPD (CONSENTIMENTO, PORTABILIDADE E ANONIMIZAÇÃO)
 * LM TEAM ASSESSORIA ESPORTIVA
 * ==============================================================================
 */

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LGPD_CURRENT_VERSION,
  LGPD_PRIVACY_VERSION,
  LGPD_TERMS_VERSION
} from '../src/config/lgpd';
import { createFirestoreHelpers } from '../server/lib/helpers';
import { createAuthMiddleware } from '../server/middleware/auth';
import { createLgpdRoutes } from '../server/routes/lgpdRoutes';

function createEnhancedMockFirestore() {
  const collections = new Map<string, Map<string, any>>();

  const getColMap = (path: string) => {
    if (!collections.has(path)) {
      collections.set(path, new Map());
    }
    return collections.get(path)!;
  };

  function makeDocRef(collectionPath: string, id: string): any {
    const col = getColMap(collectionPath);
    const ref: any = {
      id,
      path: `${collectionPath}/${id}`,
      async get() {
        const exists = col.has(id);
        const data = exists ? structuredClone(col.get(id)) : undefined;
        return {
          exists,
          id,
          ref,
          data: () => data
        };
      },
      async set(payload: any, opts?: { merge?: boolean }) {
        const prev = col.get(id) || {};
        col.set(id, opts?.merge ? structuredClone({ ...prev, ...payload }) : structuredClone({ ...payload }));
      },
      async delete() {
        col.delete(id);
      },
      collection(subName: string) {
        return makeCollectionRef(`${collectionPath}/${id}/${subName}`);
      }
    };
    return ref;
  }

  function makeCollectionRef(collectionPath: string): any {
    const col = getColMap(collectionPath);
    return {
      doc(id: string) {
        return makeDocRef(collectionPath, id);
      },
      async get() {
        const docs = Array.from(col.entries()).map(([id, data]) => ({
          id,
          ref: makeDocRef(collectionPath, id),
          data: () => structuredClone(data)
        }));
        return {
          empty: docs.length === 0,
          docs,
          forEach(cb: (d: any) => void) {
            docs.forEach(cb);
          }
        };
      },
      where(field: string, _op: string, val: any) {
        return {
          limit(_n: number) {
            return {
              async get() {
                const docs = Array.from(col.entries())
                  .filter(([, data]) => data?.[field] === val)
                  .map(([id, data]) => ({
                    id,
                    ref: makeDocRef(collectionPath, id),
                    data: () => structuredClone(data)
                  }));
                return { empty: docs.length === 0, docs };
              }
            };
          }
        };
      },
      orderBy() {
        return {
          limit() {
            return {
              async get() {
                const docs = Array.from(col.entries()).map(([id, data]) => ({
                  id,
                  ref: makeDocRef(collectionPath, id),
                  data: () => structuredClone(data)
                }));
                return {
                  empty: docs.length === 0,
                  docs,
                  forEach(cb: (d: any) => void) {
                    docs.forEach(cb);
                  }
                };
              }
            };
          }
        };
      }
    };
  }

  return {
    collections,
    collection(path: string) {
      return makeCollectionRef(path);
    }
  };
}

function buildTestApp(options?: { withStorage?: boolean }) {
  const mockDb = createEnhancedMockFirestore();
  const deleteUserMock = vi.fn(async (uid: string) => {
    if (uid === 'missing_auth_uid') {
      const err: any = new Error('User not found');
      err.code = 'auth/user-not-found';
      throw err;
    }
  });

  const mockAuth = {
    async verifyIdToken(token: string) {
      if (token === 'valid_athlete_token') {
        return { uid: 'athlete_1', email: 'atleta1@athlete.lmteam.com' };
      }
      if (token === 'valid_other_athlete_token') {
        return { uid: 'athlete_2', email: 'atleta2@athlete.lmteam.com' };
      }
      if (token === 'valid_coach_token') {
        return { uid: 'coach_1', email: 'coach1@lmteam.com.br', role: 'coach' };
      }
      if (token === 'valid_admin_token') {
        return { uid: 'admin_1', email: 'admin@lmteam.com.br', admin: true, role: 'admin' };
      }
      throw new Error('INVALID_TOKEN');
    },
    deleteUser: deleteUserMock
  };

  const deleteFilesMock = vi.fn(async (_opts: { prefix: string }) => {});
  const mockStorage = options?.withStorage === false ? undefined : { deleteFiles: deleteFilesMock };

  const helpers = createFirestoreHelpers(mockDb);
  const authenticateUser = createAuthMiddleware(mockDb, mockAuth);

  const app = express();
  app.use(express.json());
  app.use(
    createLgpdRoutes({
      db: mockDb,
      authService: mockAuth,
      storage: mockStorage,
      authenticateUser,
      helpers
    })
  );

  return {
    app,
    mockDb,
    mockAuth,
    deleteUserMock,
    deleteFilesMock
  };
}

async function seedBaseData(mockDb: ReturnType<typeof createEnhancedMockFirestore>) {
  await mockDb.collection('users').doc('athlete_1').set({
    id: 'athlete_1',
    email: 'atleta1@athlete.lmteam.com',
    name: 'Carlos Silva',
    role: 'athlete',
    athleteId: 'ath-01',
    phone: '(11) 98765-4321',
    cpf: '123.456.789-00',
    birthDate: '1994-05-10',
    status: 'Ativo',
    password: 'legacy-secret-password'
  });

  await mockDb.collection('athletes').doc('ath-01').set({
    id: 'ath-01',
    name: 'Carlos Silva',
    email: 'atleta1@athlete.lmteam.com',
    phone: '(11) 98765-4321',
    cpf: '123.456.789-00',
    birthDate: '1994-05-10',
    avatar: 'https://storage.googleapis.com/bucket/athletes/ath-01/avatar.jpg',
    notes: 'Histórico clínico confidencial',
    measurementsHistory: [{ date: '2026-01-10', weightKg: 82.5, bodyFatPercentage: 11.2 }],
    status: 'Ativo',
    accessPassword: 'legacy-access-password'
  });

  const athRef = mockDb.collection('athletes').doc('ath-01');
  await athRef.collection('prescriptions').doc('workouts').set({
    modality: 'workouts',
    splits: [{ id: 'split-a', name: 'Treino A - Peito' }],
    tempPassword: 'should-be-stripped'
  });
  await athRef.collection('prescriptions').doc('nutrition').set({
    modality: 'nutrition',
    dailyTargetCalories: 2600
  });
  await athRef.collection('checkins').doc('chk-01').set({
    date: '2026-02-01',
    weightKg: 82.1,
    notes: 'Treino concluído sem dor'
  });
  await athRef.collection('checkins').doc('chk-02').set({
    date: '2026-02-08',
    weightKg: 81.8
  });

  await mockDb.collection('users').doc('athlete_2').set({
    id: 'athlete_2',
    email: 'atleta2@athlete.lmteam.com',
    name: 'Bruno Oliveira',
    role: 'athlete',
    athleteId: 'ath-02',
    status: 'Ativo'
  });

  await mockDb.collection('users').doc('coach_1').set({
    id: 'coach_1',
    email: 'coach1@lmteam.com.br',
    name: 'Treinador Marcos',
    role: 'coach',
    prescriberId: 'presc-01',
    status: 'Ativo'
  });
  await mockDb.collection('prescribers').doc('presc-01').set({
    id: 'presc-01',
    name: 'Treinador Marcos',
    roleType: 'Head Coach',
    email: 'coach1@lmteam.com.br',
    phone: '(11) 99111-2233',
    birthDate: '1988-03-20',
    avatar: 'https://storage.googleapis.com/bucket/avatars/coach_1/photo.png',
    bio: 'Especialista em fisiculturismo',
    status: 'Ativo',
    isAdmin: false,
    isMaster: false
  });

  await mockDb.collection('users').doc('admin_1').set({
    id: 'admin_1',
    email: 'admin@lmteam.com.br',
    name: 'Administrador Geral',
    role: 'admin',
    isAdmin: true,
    isMaster: true,
    status: 'Ativo'
  });
  await mockDb.collection('admins').doc('admin_1').set({
    uid: 'admin_1',
    email: 'admin@lmteam.com.br'
  });
}

function getAuditLogs(mockDb: ReturnType<typeof createEnhancedMockFirestore>) {
  return Array.from(mockDb.collections.get('audit_logs')?.values() || []);
}

describe('Rotas LGPD - Consentimento, Portabilidade e Anonimização', () => {
  let app: express.Express;
  let mockDb: ReturnType<typeof createEnhancedMockFirestore>;
  let deleteUserMock: ReturnType<typeof vi.fn>;
  let deleteFilesMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const setup = buildTestApp();
    app = setup.app;
    mockDb = setup.mockDb;
    deleteUserMock = setup.deleteUserMock;
    deleteFilesMock = setup.deleteFilesMock;
    await seedBaseData(mockDb);
  });

  describe('Autenticação Obrigatória (401)', () => {
    it('deve retornar 401 quando não autenticado em GET /api/lgpd/consent-status', async () => {
      const res = await request(app).get('/api/lgpd/consent-status');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('deve retornar 401 quando não autenticado em POST /api/lgpd/consent', async () => {
      const res = await request(app)
        .post('/api/lgpd/consent')
        .send({ acceptedTerms: true, acceptedPrivacy: true, acceptedHealthData: true });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('deve retornar 401 quando não autenticado em GET /api/lgpd/my-data', async () => {
      const res = await request(app).get('/api/lgpd/my-data');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('deve retornar 401 quando não autenticado em POST /api/admin/lgpd/anonymize-user', async () => {
      const res = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .send({ targetUid: 'athlete_1', reason: 'Solicitação formal do titular' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });
  });

  describe('Consentimento LGPD (/api/lgpd/consent-status & /api/lgpd/consent)', () => {
    it('GET /api/lgpd/consent-status retorna accepted: false antes do aceite', async () => {
      const res = await request(app)
        .get('/api/lgpd/consent-status')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        currentVersion: LGPD_CURRENT_VERSION,
        accepted: false,
        consent: null
      });
    });

    it('POST /api/lgpd/consent rejeita acceptedHealthData: false com 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/lgpd/consent')
        .set('Authorization', 'Bearer valid_athlete_token')
        .send({
          acceptedTerms: true,
          acceptedPrivacy: true,
          acceptedHealthData: false
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('POST /api/lgpd/consent persiste consentimento, grava audit log e atualiza consent-status', async () => {
      const postRes = await request(app)
        .post('/api/lgpd/consent')
        .set('Authorization', 'Bearer valid_athlete_token')
        .send({
          acceptedTerms: true,
          acceptedPrivacy: true,
          acceptedHealthData: true
        });

      expect(postRes.status).toBe(200);
      expect(postRes.body.success).toBe(true);
      expect(postRes.body.consent).toMatchObject({
        version: LGPD_CURRENT_VERSION,
        termsVersion: LGPD_TERMS_VERSION,
        privacyVersion: LGPD_PRIVACY_VERSION,
        healthDataConsent: true
      });
      expect(typeof postRes.body.consent.acceptedAt).toBe('string');

      const storedUser = mockDb.collections.get('users')?.get('athlete_1');
      expect(storedUser?.lgpdConsent).toEqual(postRes.body.consent);

      const logs = getAuditLogs(mockDb);
      const consentLog = logs.find((l) => l.action === 'LGPD_CONSENT_ACCEPTED');
      expect(consentLog).toBeDefined();
      expect(consentLog?.actorUid).toBe('athlete_1');
      expect(consentLog?.resource).toBe('lgpd');
      expect(consentLog?.resourceId).toBe('athlete_1');
      expect(consentLog?.changes).toEqual({ version: LGPD_CURRENT_VERSION });

      const statusRes = await request(app)
        .get('/api/lgpd/consent-status')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(statusRes.status).toBe(200);
      expect(statusRes.body).toEqual({
        success: true,
        currentVersion: LGPD_CURRENT_VERSION,
        accepted: true,
        consent: postRes.body.consent
      });
    });

    it('GET /api/lgpd/consent-status retorna accepted: false quando versão anterior diverge da atual', async () => {
      await mockDb.collection('users').doc('athlete_1').set(
        {
          lgpdConsent: {
            version: '2024-01',
            termsVersion: '0.9',
            privacyVersion: '0.9',
            healthDataConsent: true,
            acceptedAt: '2024-01-15T10:00:00.000Z'
          }
        },
        { merge: true }
      );

      const res = await request(app)
        .get('/api/lgpd/consent-status')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(res.status).toBe(200);
      expect(res.body.accepted).toBe(false);
      expect(res.body.currentVersion).toBe(LGPD_CURRENT_VERSION);
      expect(res.body.consent?.version).toBe('2024-01');
    });
  });

  describe('Portabilidade de Dados (/api/lgpd/my-data & /api/lgpd/export/:subjectUid)', () => {
    it('GET /api/lgpd/my-data retorna dados sanitizados, header Content-Disposition e grava audit log LGPD_DATA_EXPORTED', async () => {
      const res = await request(app)
        .get('/api/lgpd/my-data')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="lm-team-lgpd-export-athlete_1.json"');
      expect(res.body.lgpdVersion).toBe(LGPD_CURRENT_VERSION);
      expect(res.body.subjectUid).toBe('athlete_1');
      expect(typeof res.body.exportedAt).toBe('string');

      expect(res.body.user).toMatchObject({
        id: 'athlete_1',
        name: 'Carlos Silva',
        email: 'atleta1@athlete.lmteam.com'
      });
      expect(res.body.user.password).toBeUndefined();

      expect(res.body.athlete).toMatchObject({
        id: 'ath-01',
        name: 'Carlos Silva',
        cpf: '123.456.789-00'
      });
      expect(res.body.athlete.accessPassword).toBeUndefined();

      expect(res.body.prescriptions).toHaveLength(2);
      const workoutPrescription = res.body.prescriptions.find((p: any) => p.id === 'workouts');
      expect(workoutPrescription).toBeDefined();
      expect(workoutPrescription.tempPassword).toBeUndefined();

      expect(res.body.checkins).toHaveLength(2);
      expect(res.body.prescriber).toBeNull();

      const exportLog = getAuditLogs(mockDb).find((l) => l.action === 'LGPD_DATA_EXPORTED');
      expect(exportLog).toBeDefined();
      expect(exportLog?.actorUid).toBe('athlete_1');
      expect(exportLog?.resource).toBe('lgpd');
      expect(exportLog?.resourceId).toBe('athlete_1');
    });

    it('Atleta NÃO pode exportar dados de outro titular via GET /api/lgpd/export/athlete_2 (403 FORBIDDEN)', async () => {
      const res = await request(app)
        .get('/api/lgpd/export/athlete_2')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('FORBIDDEN');
    });

    it('Administrador Geral PODE exportar dados de qualquer titular via GET /api/lgpd/export/:subjectUid (200)', async () => {
      const res = await request(app)
        .get('/api/lgpd/export/athlete_1')
        .set('Authorization', 'Bearer valid_admin_token');

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="lm-team-lgpd-export-athlete_1.json"');
      expect(res.body.subjectUid).toBe('athlete_1');
      expect(res.body.user?.name).toBe('Carlos Silva');
      expect(res.body.athlete?.id).toBe('ath-01');
      expect(res.body.prescriptions).toHaveLength(2);
      expect(res.body.checkins).toHaveLength(2);

      const exportLog = getAuditLogs(mockDb).find(
        (l) => l.action === 'LGPD_DATA_EXPORTED' && l.actorUid === 'admin_1'
      );
      expect(exportLog).toBeDefined();
      expect(exportLog?.resourceId).toBe('athlete_1');
    });
  });

  describe('Anonimização e Exclusão LGPD (/api/admin/lgpd/anonymize-user)', () => {
    it('Usuário não-admin (atleta ou treinador) NÃO pode executar anonimização (403 FORBIDDEN)', async () => {
      const athleteRes = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_athlete_token')
        .send({ targetUid: 'athlete_2', reason: 'Tentativa não autorizada' });

      expect(athleteRes.status).toBe(403);
      expect(athleteRes.body.error).toBe('FORBIDDEN');

      const coachRes = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_coach_token')
        .send({ targetUid: 'athlete_1', reason: 'Tentativa por treinador' });

      expect(coachRes.status).toBe(403);
      expect(coachRes.body.error).toBe('FORBIDDEN');
    });

    it('Admin NÃO pode anonimizar a si mesmo (400 FORBIDDEN)', async () => {
      const res = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ targetUid: 'admin_1', reason: 'Autoexclusão bloqueada' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('FORBIDDEN');
    });

    it('Rejeita payload inválido com 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ targetUid: 'athlete_1', reason: 'abc' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('Admin anonimiza titular, limpa subcoleções, remove /admins, deleta Auth/Storage e registra audit log sem vazar PII', async () => {
      // Seed an /admins entry for athlete_1 to verify removal when present
      await mockDb.collection('admins').doc('athlete_1').set({ uid: 'athlete_1' });

      const res = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          targetUid: 'athlete_1',
          reason: 'Solicitação formal de eliminação de dados (Art. 18, VI LGPD)',
          deleteAuthAccount: true
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.targetUid).toBe('athlete_1');
      expect(typeof res.body.anonymizedAt).toBe('string');
      expect(res.body.purgedSubcollections).toBe(4);
      expect(res.body.authDeleted).toBe(true);

      // Verify /users/athlete_1 PII purged
      const anonymizedUser = mockDb.collections.get('users')?.get('athlete_1');
      expect(anonymizedUser).toMatchObject({
        id: 'athlete_1',
        name: 'Titular Anonimizado (LGPD)',
        email: 'anonimizado@lgpd.invalid',
        role: 'athlete',
        status: 'Inativo',
        phone: '',
        cpf: '',
        birthDate: '',
        avatar: '',
        bio: '',
        isAdmin: false,
        isMaster: false,
        anonymizationReason: 'Solicitação formal de eliminação de dados (Art. 18, VI LGPD)'
      });
      expect(anonymizedUser?.athleteId).toBeUndefined();

      // Verify /athletes/ath-01 PII purged
      const anonymizedAthlete = mockDb.collections.get('athletes')?.get('ath-01');
      expect(anonymizedAthlete).toMatchObject({
        id: 'ath-01',
        name: 'Titular Anonimizado (LGPD)',
        email: '',
        phone: '',
        cpf: '',
        birthDate: '',
        avatar: '',
        notes: '',
        measurementsHistory: [],
        status: 'Inativo'
      });

      // Verify subcollections deleted
      expect(mockDb.collections.get('athletes/ath-01/prescriptions')?.size ?? 0).toBe(0);
      expect(mockDb.collections.get('athletes/ath-01/checkins')?.size ?? 0).toBe(0);

      // Verify /admins doc removed
      expect(mockDb.collections.get('admins')?.has('athlete_1')).toBe(false);

      // Verify Firebase Auth & Storage cleanup invocations
      expect(deleteUserMock).toHaveBeenCalledWith('athlete_1');
      expect(deleteFilesMock).toHaveBeenCalledWith({ prefix: 'athletes/ath-01/' });
      expect(deleteFilesMock).toHaveBeenCalledWith({ prefix: 'avatars/athlete_1/' });

      // Verify audit log recorded without leaking purged PII
      const anonymizeLog = getAuditLogs(mockDb).find((l) => l.action === 'LGPD_DATA_ANONYMIZED');
      expect(anonymizeLog).toBeDefined();
      expect(anonymizeLog?.actorUid).toBe('admin_1');
      expect(anonymizeLog?.resource).toBe('lgpd');
      expect(anonymizeLog?.resourceId).toBe('athlete_1');

      const serializedLog = JSON.stringify(anonymizeLog);
      expect(serializedLog).not.toContain('Carlos Silva');
      expect(serializedLog).not.toContain('atleta1@athlete.lmteam.com');
      expect(serializedLog).not.toContain('123.456.789-00');
      expect(serializedLog).not.toContain('(11) 98765-4321');
    });

    it('Admin anonimiza prescritor limpando /prescribers/{prescriberId}', async () => {
      const res = await request(app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          targetUid: 'coach_1',
          reason: 'Encerramento contratual e anonimização LGPD'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.purgedSubcollections).toBe(0);
      expect(res.body.authDeleted).toBe(true);

      const anonymizedPrescriber = mockDb.collections.get('prescribers')?.get('presc-01');
      expect(anonymizedPrescriber).toMatchObject({
        id: 'presc-01',
        name: 'Profissional Anonimizado (LGPD)',
        email: '',
        phone: '',
        birthDate: '',
        avatar: '',
        bio: '',
        status: 'Inativo',
        isAdmin: false,
        isMaster: false
      });

      expect(deleteFilesMock).toHaveBeenCalledWith({ prefix: 'avatars/coach_1/' });
    });

    it('Trata auth/user-not-found e ausência de bucket de storage sem falhar', async () => {
      const noStorageSetup = buildTestApp({ withStorage: false });
      await seedBaseData(noStorageSetup.mockDb);
      await noStorageSetup.mockDb.collection('users').doc('missing_auth_uid').set({
        id: 'missing_auth_uid',
        name: 'Sem Auth',
        email: 'semauth@teste.com',
        role: 'athlete',
        status: 'Ativo'
      });

      const res = await request(noStorageSetup.app)
        .post('/api/admin/lgpd/anonymize-user')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          targetUid: 'missing_auth_uid',
          reason: 'Remoção de registro sem conta ativa no Auth'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.authDeleted).toBe(false);
    });
  });
});
