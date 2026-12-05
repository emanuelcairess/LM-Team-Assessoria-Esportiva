/**
 * ==============================================================================
 * SUÍTE DE TESTES DAS ROTAS HTTP DE AUTENTICAÇÃO E AUTORIZAÇÃO (ZERO-TRUST)
 * LM TEAM ASSESSORIA ESPORTIVA
 * ==============================================================================
 */

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createExpressApp } from '../server';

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

let app: any;
let mockDb: ReturnType<typeof createMockFirestore>;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  mockDb = createMockFirestore();

  await mockDb.collection('users').doc('athlete_1').set({
    id: 'athlete_1',
    email: 'atleta1@athlete.lmteam.com',
    name: 'Atleta 1',
    role: 'athlete',
    athleteId: 'ath-01',
    status: 'Ativo'
  });
  await mockDb.collection('athletes').doc('ath-02').set({
    id: 'ath-02',
    name: 'Outro Aluno',
    phone: '(11) 99999-0000',
    email: 'outro@athlete.lmteam.com',
    coachId: 'coach_1',
    status: 'Ativo'
  });
  await mockDb.collection('prescribers').doc('presc-1').set({
    id: 'presc-1',
    name: 'Dra. Marina Valente',
    roleType: 'Nutricionista',
    email: 'marina@lmteam.com.br',
    phone: '(11) 98123-4567',
    birthDate: '1992-11-15',
    crm_crn_cref: 'CRN-3 45890',
    status: 'Ativo'
  });

  await mockDb.collection('users').doc('admin_1').set({
    id: 'admin_1',
    email: 'admin@lmteam.com.br',
    name: 'Administrador Teste',
    role: 'admin',
    isAdmin: true,
    isMaster: true,
    status: 'Ativo'
  });
  await mockDb.collection('admins').doc('admin_1').set({
    uid: 'admin_1',
    email: 'admin@lmteam.com.br'
  });

  const mockAuth = {
    async verifyIdToken(token: string) {
      if (token === 'valid_athlete_token') {
        return { uid: 'athlete_1', email: 'atleta1@athlete.lmteam.com' };
      }
      if (token === 'valid_admin_token') {
        return { uid: 'admin_1', email: 'admin@lmteam.com.br', admin: true, role: 'admin' };
      }
      throw new Error('INVALID_TOKEN');
    }
  };

  app = createExpressApp({
    db: mockDb,
    auth: mockAuth,
    identityToolkit: async () => ({ email: 'ok' })
  });
});

describe('Rotas HTTP de Autenticação e Segurança Zero-Trust - LM Team API', () => {
  describe('GET /api/health', () => {
    it('deve responder com status 200 e confirmar serviço ativo', async () => {
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.service).toContain('LM Team');
    });
  });

  describe('Remoção de Endpoints Inseguros / Enumeração Pública', () => {
    it('POST /api/auth/lookup-identifier público não deve mais existir (404)', async () => {
      const res = await request(app)
        .post('/api/auth/lookup-identifier')
        .send({ identifier: 'emanuelcairess@gmail.com' });

      expect(res.status).toBe(404);
    });

    it('POST /api/admin/reset-admin-access (backdoor público) não deve mais existir (404)', async () => {
      const res = await request(app)
        .post('/api/admin/reset-admin-access')
        .send({ email: 'emanuelcairess@gmail.com' });

      expect(res.status).toBe(404);
    });

    it('POST /api/admin/set-admin-dev-password não deve mais existir (404)', async () => {
      const res = await request(app)
        .post('/api/admin/set-admin-dev-password')
        .send({ email: 'emanuelcairess@gmail.com', password: 'newPassword123' });

      expect(res.status).toBe(404);
    });
  });

  describe('Proteção contra Auth Bypass via Headers Falsificáveis', () => {
    it('DEVE rejeitar x-coach-session: coach_admin sem Bearer token com 401', async () => {
      const res = await request(app)
        .post('/api/admin/delete-record')
        .set('x-coach-session', 'coach_admin')
        .send({ resource: 'athlete', resourceId: 'ath-02' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('DEVE rejeitar x-admin-session: true com token inválido retornando 401', async () => {
      const res = await request(app)
        .post('/api/admin/create-prescriber')
        .set('x-admin-session', 'true')
        .set('Authorization', 'Bearer token_falso')
        .send({ name: 'Invasor', email: 'invasor@evil.com', roleType: 'Head Coach' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_TOKEN');
    });
  });

  describe('Proteção de Catálogos e Isolamento de PII (LGPD)', () => {
    it('GET /api/prescribers sem autenticação deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app).get('/api/prescribers');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('GET /api/exercises sem autenticação deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app).get('/api/exercises');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('GET /api/prescribers autenticado como atleta deve ocultar telefone, e-mail e nascimento (PII)', async () => {
      const res = await request(app)
        .get('/api/prescribers')
        .set('Authorization', 'Bearer valid_athlete_token');

      expect(res.status).toBe(200);
      expect(res.body.prescribers.length).toBe(1);
      expect(res.body.prescribers[0].name).toBe('Dra. Marina Valente');
      expect(res.body.prescribers[0].crm_crn_cref).toBe('CRN-3 45890');
      expect(res.body.prescribers[0].phone).toBeUndefined();
      expect(res.body.prescribers[0].email).toBeUndefined();
      expect(res.body.prescribers[0].birthDate).toBeUndefined();
    });

    it('GET /api/athletes sem autenticação deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app).get('/api/athletes');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('GET /api/athletes autenticado como admin retorna todos os atletas sanitizados e atleta comum recebe apenas o próprio', async () => {
      const adminRes = await request(app)
        .get('/api/athletes')
        .set('Authorization', 'Bearer valid_admin_token');
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.success).toBe(true);
      expect(Array.isArray(adminRes.body.athletes)).toBe(true);
      expect(adminRes.body.athletes.length).toBeGreaterThanOrEqual(1);
      expect(adminRes.body.athletes[0].accessPassword).toBeUndefined();

      const athRes = await request(app)
        .get('/api/athletes')
        .set('Authorization', 'Bearer valid_athlete_token');
      expect(athRes.status).toBe(200);
      expect(athRes.body.athletes.every((a: any) => a.id === 'ath-01')).toBe(true);
    });

    it('Atleta autenticado NÃO PODE alterar senha de outro atleta via /api/admin/set-athlete-password (403)', async () => {
      const res = await request(app)
        .post('/api/admin/set-athlete-password')
        .set('Authorization', 'Bearer valid_athlete_token')
        .send({ athleteId: 'ath-02', newPassword: 'HackedPassword123' });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('FORBIDDEN');
    });
  });

  describe('Proteção de Rotas com Middleware authenticateUser', () => {
    it('GET /api/auth/me sem cabeçalho Authorization deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app).get('/api/auth/me');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('GET /api/auth/me com formato de token não-Bearer deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'InvalidFormat 12345');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('GET /api/auth/me com token falso/expirado deve retornar 401 INVALID_TOKEN', async () => {
      const res = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer token_invalido_de_teste_123');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_TOKEN');
    });

    it('POST /api/auth/validate-session sem cabeçalho deve retornar 401', async () => {
      const res = await request(app).post('/api/auth/validate-session');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('POST /api/users/self-register sem autenticação deve retornar 401', async () => {
      const res = await request(app)
        .post('/api/users/self-register')
        .send({ name: 'Hacker', role: 'admin' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('POST /api/auth/change-my-password sem autenticação deve retornar 401', async () => {
      const res = await request(app)
        .post('/api/auth/change-my-password')
        .send({ newPassword: 'newSecurePassword123' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('PUT /api/users/profile sem autenticação deve retornar 401', async () => {
      const res = await request(app)
        .put('/api/users/profile')
        .send({ name: 'Alteração Indevida' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });

    it('POST /api/admin/generate-user-reset-link sem autenticação deve retornar 401 UNAUTHENTICATED', async () => {
      const res = await request(app)
        .post('/api/admin/generate-user-reset-link')
        .send({ email: 'atleta@teste.com' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHENTICATED');
    });
  });

  describe('POST /api/auth/request-password-reset', () => {
    it('deve rejeitar requisição sem e-mail com 400 INVALID_EMAIL', async () => {
      const res = await request(app)
        .post('/api/auth/request-password-reset')
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('INVALID_EMAIL');
    });

    it('NUNCA deve vazar resetLink em requisição pública de redefinição de senha', async () => {
      const res = await request(app)
        .post('/api/auth/request-password-reset')
        .send({ email: 'usuario@teste.com' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.resetLink).toBeUndefined();
    });
  });

  describe('Validação Estrita de Payloads com Zod (400 BAD_REQUEST / INVALID_REQUEST)', () => {
    it('POST /api/admin/create-prescriber com e-mail inválido deve retornar 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/admin/create-prescriber')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ name: 'Treinador Novo', email: 'email-invalido', roleType: 'Head Coach' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('POST /api/admin/set-prescriber-password com senha menor que 6 caracteres deve retornar 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/admin/set-prescriber-password')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ prescriberId: 'presc-1', newPassword: '123' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('POST /api/admin/toggle-status com status inválido deve retornar 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/admin/toggle-status')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ resource: 'athlete', resourceId: 'ath-02', nextStatus: 'Suspenso' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('POST /api/admin/delete-record com recurso inválido deve retornar 400 BAD_REQUEST', async () => {
      const res = await request(app)
        .post('/api/admin/delete-record')
        .set('Authorization', 'Bearer valid_admin_token')
        .send({ resource: 'audit_logs', resourceId: 'log-1' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('BAD_REQUEST');
    });

    it('POST /api/auth/reset-password-with-token com senha curta deve retornar 400 INVALID_REQUEST', async () => {
      const res = await request(app)
        .post('/api/auth/reset-password-with-token')
        .send({ token: 'abc123', email: 'usuario@teste.com', newPassword: '123' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('INVALID_REQUEST');
    });
  });
});
