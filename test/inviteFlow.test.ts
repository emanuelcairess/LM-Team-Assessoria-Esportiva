import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createExpressApp } from '../server';
import {
  extractLocalBrazilianDigits,
  normalizeBrazilianWhatsAppPhone,
  formatBrazilianPhone,
  buildAthleteAuthEmail,
  extractDisplayIdentifierFromAuthEmail,
  buildInviteWhatsAppMessage,
  buildWhatsAppShareUrl
} from '../src/utils/whatsappInvite';

function createMockFirestore() {
  const collections = new Map<string, Map<string, any>>();
  const getCol = (name: string) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name)!;
  };

  return {
    collections,
    collection(name: string) {
      const col = getCol(name);
      return {
        doc(id: string) {
          return {
            async get() {
              const exists = col.has(id);
              const data = exists ? col.get(id) : undefined;
              return { exists, id, data: () => data };
            },
            async set(payload: any, opts?: { merge?: boolean }) {
              const prev = col.get(id) || {};
              col.set(id, opts?.merge ? { ...prev, ...payload } : { ...payload });
            },
            async delete() {
              col.delete(id);
            }
          };
        },
        async get() {
          const docs = Array.from(col.entries()).map(([id, data]) => ({ id, data: () => data }));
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
                    .map(([id, data]) => ({ id, data: () => data }));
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
                  const docs = Array.from(col.entries()).map(([id, data]) => ({ id, data: () => data }));
                  return { empty: docs.length === 0, docs, forEach: (cb: any) => docs.forEach(cb) };
                }
              };
            }
          };
        }
      };
    }
  };
}

describe('Fluxo de Convite WhatsApp, Primeiro Acesso Firebase Auth e Cadastro de Alunos', () => {
  describe('Utilitários src/utils/whatsappInvite.ts', () => {
    it('deve normalizar números brasileiros (com/sem +55) corretamente', () => {
      expect(extractLocalBrazilianDigits('(61) 98341-4090')).toBe('61983414090');
      expect(extractLocalBrazilianDigits('+55 (61) 98341-4090')).toBe('61983414090');
      expect(extractLocalBrazilianDigits('551132345678')).toBe('1132345678');

      expect(normalizeBrazilianWhatsAppPhone('(61) 98341-4090')).toBe('5561983414090');
      expect(normalizeBrazilianWhatsAppPhone('5561983414090')).toBe('5561983414090');
      expect(normalizeBrazilianWhatsAppPhone('12345')).toBe('');

      expect(formatBrazilianPhone('61983414090')).toBe('(61) 98341-4090');
      expect(formatBrazilianPhone('1132345678')).toBe('(11) 3234-5678');
    });

    it('deve construir e interpretar o identificador authEmail do atleta e a URL do WhatsApp', () => {
      const authEmail = buildAthleteAuthEmail('(61) 98341-4090', 'pessoal@gmail.com');
      expect(authEmail).toBe('61983414090@athlete.lmteam.com');
      expect(buildAthleteAuthEmail('123', 'Prescritor@LMTeam.com')).toBe('prescritor@lmteam.com');

      expect(extractDisplayIdentifierFromAuthEmail('61983414090@athlete.lmteam.com')).toEqual({
        display: '(61) 98341-4090',
        isAthletePhone: true
      });
      expect(extractDisplayIdentifierFromAuthEmail('coach@lmteam.com.br')).toEqual({
        display: 'coach@lmteam.com.br',
        isAthletePhone: false
      });

      const resetLink =
        'https://lm-team.example.run.app/?action=resetPassword&token=tok123&email=61983414090%40athlete.lmteam.com';
      const msg = buildInviteWhatsAppMessage({
        name: 'Emanuel Caires',
        resetLink,
        userType: 'athlete',
        phone: '(61) 98341-4090',
        isFirstAccess: true
      });
      expect(msg).toContain('Olá, Emanuel!');
      expect(msg).toContain(resetLink);
      expect(msg).toContain('(61) 98341-4090');
      expect(msg).toContain('24 horas');

      const waUrlWithPhone = buildWhatsAppShareUrl('(61) 98341-4090', msg);
      expect(waUrlWithPhone.startsWith('https://api.whatsapp.com/send?phone=5561983414090&text=')).toBe(true);
      expect(decodeURIComponent(waUrlWithPhone.split('&text=')[1])).toContain(resetLink);

      const waUrlWithoutPhone = buildWhatsAppShareUrl(undefined, msg);
      expect(waUrlWithoutPhone.startsWith('https://api.whatsapp.com/send?text=')).toBe(true);
    });
  });

  describe('Integração Backend: Primeiro Acesso, RBAC e PUT /api/athletes/:athleteId', () => {
    let app: any;
    let mockDb: ReturnType<typeof createMockFirestore>;
    const authUsersByUid = new Map<string, any>();
    const authUsersByEmail = new Map<string, any>();
    const customClaimsByUid = new Map<string, Record<string, any>>();
    let createdCounter = 0;

    beforeAll(async () => {
      process.env.NODE_ENV = 'test';
      mockDb = createMockFirestore();

      await mockDb.collection('users').doc('admin_1').set({
        id: 'admin_1',
        email: 'admin@lmteam.com.br',
        name: 'Admin Geral',
        role: 'admin',
        isAdmin: true,
        isMaster: true,
        status: 'Ativo'
      });
      await mockDb.collection('admins').doc('admin_1').set({
        uid: 'admin_1',
        email: 'admin@lmteam.com.br',
        isMaster: true
      });

      await mockDb.collection('users').doc('master_1').set({
        id: 'master_1',
        email: 'master@lmteam.com.br',
        name: 'Head Coach Master',
        role: 'coach',
        prescriberId: 'presc-master',
        isAdmin: false,
        isMaster: true,
        status: 'Ativo'
      });
      await mockDb.collection('prescribers').doc('presc-master').set({
        id: 'presc-master',
        name: 'Head Coach Master',
        email: 'master@lmteam.com.br',
        roleType: 'Head Coach',
        isAdmin: false,
        isMaster: true,
        status: 'Ativo',
        firebaseUid: 'master_1'
      });

      await mockDb.collection('prescribers').doc('presc-admin').set({
        id: 'presc-admin',
        name: 'Admin Geral',
        email: 'admin@lmteam.com.br',
        roleType: 'Administrador Geral',
        isAdmin: true,
        isMaster: true,
        status: 'Ativo',
        firebaseUid: 'admin_1'
      });

      await mockDb.collection('users').doc('nutri_unlinked').set({
        id: 'nutri_unlinked',
        email: 'nutri.sem.vinculo@lmteam.com.br',
        name: 'Nutricionista Sem Vínculo',
        role: 'nutritionist',
        prescriberId: 'presc-nutri-unlinked',
        isAdmin: false,
        isMaster: false,
        assignedAthleteIds: [],
        status: 'Ativo'
      });

      await mockDb.collection('athletes').doc('ath-01').set({
        id: 'ath-01',
        name: 'Emanuel Caires',
        phone: '(61) 98341-4090',
        email: 'admin@lmteam.com.br', // Colide propositalmente com admin para testar prioridade ao telefone
        category: 'Avançado / Classic Physique',
        goal: 'Hipertrofia',
        coachId: 'master_1',
        status: 'Ativo'
      });

      const mockAuth = {
        async verifyIdToken(token: string) {
          if (token === 'valid_admin_token') {
            return { uid: 'admin_1', email: 'admin@lmteam.com.br', admin: true, isMaster: true, role: 'admin' };
          }
          if (token === 'valid_master_token') {
            return { uid: 'master_1', email: 'master@lmteam.com.br', admin: false, isMaster: true, role: 'coach' };
          }
          if (token === 'valid_nutri_unlinked_token') {
            return {
              uid: 'nutri_unlinked',
              email: 'nutri.sem.vinculo@lmteam.com.br',
              admin: false,
              isMaster: false,
              role: 'nutritionist'
            };
          }
          if (token.startsWith('token_for_')) {
            const uid = token.replace('token_for_', '');
            const rec = authUsersByUid.get(uid);
            if (rec) {
              const claims = customClaimsByUid.get(uid) || {};
              return { uid: rec.uid, email: rec.email, ...claims };
            }
          }
          throw new Error('INVALID_TOKEN');
        },
        async getUserByEmail(email: string) {
          const clean = email.toLowerCase().trim();
          const rec = authUsersByEmail.get(clean);
          if (!rec) {
            const err: any = new Error('There is no user record corresponding to the provided identifier.');
            err.code = 'auth/user-not-found';
            throw err;
          }
          return rec;
        },
        async createUser(payload: {
          email: string;
          password?: string;
          displayName?: string;
          emailVerified?: boolean;
        }) {
          createdCounter += 1;
          const uid = `created_uid_${createdCounter}`;
          const cleanEmail = payload.email.toLowerCase().trim();
          const rec = {
            uid,
            email: cleanEmail,
            password: payload.password,
            displayName: payload.displayName,
            emailVerified: Boolean(payload.emailVerified)
          };
          authUsersByUid.set(uid, rec);
          authUsersByEmail.set(cleanEmail, rec);
          return rec;
        },
        async updateUser(uid: string, updates: Record<string, any>) {
          const rec = authUsersByUid.get(uid);
          if (!rec) throw new Error('auth/user-not-found');
          const next = { ...rec, ...updates };
          authUsersByUid.set(uid, next);
          if (next.email) authUsersByEmail.set(next.email.toLowerCase().trim(), next);
          return next;
        },
        async setCustomUserClaims(uid: string, claims: Record<string, any>) {
          customClaimsByUid.set(uid, claims);
        }
      };

      app = createExpressApp({
        db: mockDb,
        auth: mockAuth,
        identityToolkit: async () => ({ email: 'ok' })
      });
    });

    let generatedToken = '';
    let generatedAuthEmail = '';
    let createdAthleteUid = '';

    it('POST /api/admin/generate-user-reset-link para aluno resolve authEmail pelo telefone (nunca e-mail do admin)', async () => {
      const res = await request(app)
        .post('/api/admin/generate-user-reset-link')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          userType: 'athlete',
          targetId: 'ath-01',
          targetName: 'Emanuel Caires',
          phone: '(61) 98341-4090',
          email: 'admin@lmteam.com.br'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.authEmail).toBe('61983414090@athlete.lmteam.com');
      expect(typeof res.body.resetLink).toBe('string');

      const parsedUrl = new URL(res.body.resetLink);
      expect(parsedUrl.searchParams.get('action')).toBe('resetPassword');
      expect(parsedUrl.searchParams.get('email')).toBe('61983414090@athlete.lmteam.com');
      generatedToken = parsedUrl.searchParams.get('token') || '';
      generatedAuthEmail = parsedUrl.searchParams.get('email') || '';
      expect(generatedToken.length).toBeGreaterThan(20);
    });

    it('POST /api/auth/verify-reset-token deve validar o token gerado antes da ativação', async () => {
      const res = await request(app)
        .post('/api/auth/verify-reset-token')
        .send({ token: generatedToken, email: generatedAuthEmail });

      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(true);
    });

    it('POST /api/auth/reset-password-with-token deve criar usuário no Auth no 1º acesso, vincular Firestore, setar claims e invalidar reuso', async () => {
      const res = await request(app)
        .post('/api/auth/reset-password-with-token')
        .send({
          token: generatedToken,
          email: generatedAuthEmail,
          newPassword: 'SenhaForteAtleta123!'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const createdUser = authUsersByEmail.get('61983414090@athlete.lmteam.com');
      expect(createdUser).toBeDefined();
      expect(createdUser.password).toBe('SenhaForteAtleta123!');
      expect(createdUser.emailVerified).toBe(true);
      createdAthleteUid = createdUser.uid;

      const athSnap = await mockDb.collection('athletes').doc('ath-01').get();
      expect(athSnap.data()?.firebaseUid).toBe(createdAthleteUid);

      const userSnap = await mockDb.collection('users').doc(createdAthleteUid).get();
      expect(userSnap.exists).toBe(true);
      expect(userSnap.data()?.role).toBe('athlete');
      expect(userSnap.data()?.athleteId).toBe('ath-01');
      expect(userSnap.data()?.status).toBe('Ativo');

      expect(customClaimsByUid.get(createdAthleteUid)).toEqual({
        role: 'athlete',
        admin: false,
        isMaster: false
      });

      // Reuso do mesmo token deve ser recusado
      const reuseRes = await request(app)
        .post('/api/auth/reset-password-with-token')
        .send({
          token: generatedToken,
          email: generatedAuthEmail,
          newPassword: 'OutraSenhaQualquer123!'
        });
      expect(reuseRes.status).toBe(400);
      expect(reuseRes.body.error).toBe('INVALID_TOKEN');
    });

    it('GET /api/auth/me autenticado com o atleta recém-criado retorna perfil completo com id ath-01', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer token_for_${createdAthleteUid}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.user.athleteId).toBe('ath-01');
      expect(res.body.user.profile.id).toBe('ath-01');
      expect(res.body.user.profile.goal).toBe('Hipertrofia');
      expect(res.body.user.profile.category).toBe('Avançado / Classic Physique');
    });

    it('RBAC: nutricionista sem vínculo (403), Master para Admin (403) e colisão de e-mail admin sem telefone (400)', async () => {
      const nutriRes = await request(app)
        .post('/api/admin/generate-user-reset-link')
        .set('Authorization', 'Bearer valid_nutri_unlinked_token')
        .send({
          userType: 'athlete',
          targetId: 'ath-01',
          phone: '(61) 98341-4090'
        });
      expect(nutriRes.status).toBe(403);
      expect(nutriRes.body.error).toBe('FORBIDDEN');

      const masterAdminRes = await request(app)
        .post('/api/admin/generate-user-reset-link')
        .set('Authorization', 'Bearer valid_master_token')
        .send({
          userType: 'prescriber',
          targetId: 'presc-admin',
          email: 'admin@lmteam.com.br'
        });
      expect(masterAdminRes.status).toBe(403);
      expect(masterAdminRes.body.error).toBe('FORBIDDEN');

      const collisionRes = await request(app)
        .post('/api/admin/generate-user-reset-link')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          userType: 'athlete',
          targetId: 'ath-draft-sem-tel',
          email: 'admin@lmteam.com.br'
        });
      expect(collisionRes.status).toBe(400);
      expect(collisionRes.body.error).toBe('INVALID_EMAIL');
    });

    it('PUT /api/athletes/:athleteId persiste para Admin, bloqueia atleta (403) e rejeita senhas em texto plano (400)', async () => {
      const createRes = await request(app)
        .put('/api/athletes/ath-new-1')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({
          name: 'Novo Atleta Teste',
          phone: '(11) 97777-8888',
          goal: 'Cutting'
        });

      expect(createRes.status).toBe(200);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.athlete.id).toBe('ath-new-1');

      const savedAth = await mockDb.collection('athletes').doc('ath-new-1').get();
      expect(savedAth.exists).toBe(true);
      expect(savedAth.data()?.name).toBe('Novo Atleta Teste');

      const athForbidden = await request(app)
        .put('/api/athletes/ath-01')
        .set('Authorization', `Bearer token_for_${createdAthleteUid}`)
        .send({ name: 'Tentativa Inválida' });
      expect(athForbidden.status).toBe(403);
      expect(athForbidden.body.error).toBe('FORBIDDEN');

      const secretFieldRes = await request(app)
        .put('/api/athletes/ath-new-1')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ name: 'Com Senha', accessPassword: '123456' });
      expect(secretFieldRes.status).toBe(400);
      expect(secretFieldRes.body.error).toBe('BAD_REQUEST');
    });
  });
});
