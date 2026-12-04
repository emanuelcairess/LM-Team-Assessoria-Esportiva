/**
 * ==============================================================================
 * SIMULAÇÃO DE PERSISTÊNCIA DE PRESCRITORES, RBAC E GESTÃO DE SENHAS (AUTH REAL)
 * LM TEAM ASSESSORIA ESPORTIVA
 * ==============================================================================
 */

import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createExpressApp } from '../server';

function createInMemoryFirestore() {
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
        }
      };
    }
  };
}

let app: any;
let mockDb: ReturnType<typeof createInMemoryFirestore>;
const authUsersByEmail = new Map<string, { uid: string; email: string; password?: string; claims?: any }>();

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.APP_URL = 'https://app.lmteam.com.br';
  mockDb = createInMemoryFirestore();

  // Seed authoritative admin record
  await mockDb.collection('admins').doc('admin_uid_01').set({
    uid: 'admin_uid_01',
    email: 'admin@lmteam.com.br',
    isMaster: true
  });
  await mockDb.collection('users').doc('admin_uid_01').set({
    id: 'admin_uid_01',
    email: 'admin@lmteam.com.br',
    name: 'Admin Geral',
    role: 'admin',
    isAdmin: true,
    isMaster: true,
    status: 'Ativo'
  });
  await mockDb.collection('exercises').doc('ex-01').set({
    id: 'ex-01',
    name: 'Supino Reto',
    targetMuscle: 'Peitoral',
    defaultRestSeconds: 90
  });

  const mockAuth = {
    async verifyIdToken(token: string) {
      if (token === 'admin_bearer_token') {
        return { uid: 'admin_uid_01', email: 'admin@lmteam.com.br', admin: true, isMaster: true, role: 'admin' };
      }
      throw new Error('INVALID_TOKEN');
    },
    async getUserByEmail(email: string) {
      const u = authUsersByEmail.get(email.toLowerCase());
      if (!u) {
        const err: any = new Error('User not found');
        err.code = 'auth/user-not-found';
        throw err;
      }
      return u;
    },
    async createUser(params: { email: string; password?: string; displayName?: string }) {
      const uid = `uid_${authUsersByEmail.size + 1}`;
      const rec = { uid, email: params.email.toLowerCase(), password: params.password };
      authUsersByEmail.set(rec.email, rec);
      return rec;
    },
    async updateUser(uid: string, params: { password?: string }) {
      for (const u of authUsersByEmail.values()) {
        if (u.uid === uid) {
          u.password = params.password;
          return u;
        }
      }
      throw new Error('auth/user-not-found');
    },
    async setCustomUserClaims(uid: string, claims: Record<string, any>) {
      for (const u of authUsersByEmail.values()) {
        if (u.uid === uid) {
          u.claims = claims;
          return;
        }
      }
    },
    async generatePasswordResetLink(email: string) {
      return `https://app.lmteam.com.br/reset?oob=${encodeURIComponent(email)}`;
    }
  };

  app = createExpressApp({
    db: mockDb,
    auth: mockAuth,
    identityToolkit: async () => ({ ok: true })
  });
});

describe('Persistência Autoritativa de Prescritores, RBAC por Especialidade e Tokens de Reset', () => {
  const testPrescriberId = 'presc-nutri-test-01';
  const testPrescriberData = {
    id: testPrescriberId,
    name: 'Dra. Juliana Nutricionista',
    email: 'juliana.nutri@lmteam.com.br',
    roleType: 'Nutricionista',
    phone: '(11) 98888-7777',
    birthDate: '1990-04-12',
    crm_crn_cref: 'CRN-3 12345',
    isAdmin: false,
    isMaster: false,
    status: 'Ativo'
  };

  it('1. Deve criar nutricionista com Bearer admin, mapear role="nutritionist" e sincronizar Custom Claims', async () => {
    const res = await request(app)
      .post('/api/admin/create-prescriber')
      .set('Authorization', 'Bearer admin_bearer_token')
      .send(testPrescriberData);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.prescriber.id).toBe(testPrescriberId);

    const authUser = authUsersByEmail.get('juliana.nutri@lmteam.com.br');
    expect(authUser).toBeDefined();
    expect(authUser?.claims).toEqual({
      role: 'nutritionist',
      admin: false,
      isMaster: false
    });

    const userDocSnap = await mockDb.collection('users').doc(authUser!.uid).get();
    expect(userDocSnap.exists).toBe(true);
    expect(userDocSnap.data().role).toBe('nutritionist');
  });

  it('2. Deve listar o prescritor autenticado via GET /api/prescribers', async () => {
    const res = await request(app)
      .get('/api/prescribers')
      .set('Authorization', 'Bearer admin_bearer_token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const found = res.body.prescribers.find((p: any) => p.id === testPrescriberId);
    expect(found).toBeDefined();
    expect(found.name).toBe(testPrescriberData.name);
    expect(found.password).toBeUndefined();
    expect(found.accessPassword).toBeUndefined();
  });

  it('3. Deve definir senha para prescritor existente com Bearer admin e atualizar no Firebase Auth', async () => {
    const res = await request(app)
      .post('/api/admin/set-prescriber-password')
      .set('Authorization', 'Bearer admin_bearer_token')
      .send({
        prescriberId: testPrescriberId,
        newPassword: 'NutriPassword2026!'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(authUsersByEmail.get('juliana.nutri@lmteam.com.br')?.password).toBe('NutriPassword2026!');
  });

  it('4. Deve retornar 404 NOT_FOUND ao tentar definir senha de prescritor inexistente (sem auto-fabricação)', async () => {
    const res = await request(app)
      .post('/api/admin/set-prescriber-password')
      .set('Authorization', 'Bearer admin_bearer_token')
      .send({
        prescriberId: 'presc-inexistente-999',
        newPassword: 'Personal10'
      });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('NOT_FOUND');
  });

  it('5. Deve listar exercícios autenticado via GET /api/exercises', async () => {
    const res = await request(app)
      .get('/api/exercises')
      .set('Authorization', 'Bearer admin_bearer_token');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.exercises.length).toBe(1);
  });

  it('6. Deve rejeitar senhas com menos de 6 caracteres com 400 BAD_REQUEST', async () => {
    const res = await request(app)
      .post('/api/admin/set-prescriber-password')
      .set('Authorization', 'Bearer admin_bearer_token')
      .send({
        prescriberId: testPrescriberId,
        newPassword: '123'
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('BAD_REQUEST');
  });

  it('7. Fluxo completo de token de reset persistido (hash SHA-256 no Firestore) de uso único', async () => {
    const genRes = await request(app)
      .post('/api/admin/generate-user-reset-link')
      .set('Authorization', 'Bearer admin_bearer_token')
      .send({ email: 'juliana.nutri@lmteam.com.br' });

    expect(genRes.status).toBe(200);
    expect(genRes.body.resetLink).toContain('https://app.lmteam.com.br/?action=resetPassword&token=');

    const url = new URL(genRes.body.resetLink);
    const token = url.searchParams.get('token')!;
    expect(token.length).toBeGreaterThanOrEqual(48);

    // Token raw MUST NOT be stored as document key (only SHA-256 hash)
    const rawSnap = await mockDb.collection('password_reset_tokens').doc(token).get();
    expect(rawSnap.exists).toBe(false);

    // Verify valid token
    const verifyRes = await request(app)
      .post('/api/auth/verify-reset-token')
      .send({ token, email: 'juliana.nutri@lmteam.com.br' });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.valid).toBe(true);

    // Consume token to update password
    const consumeRes = await request(app)
      .post('/api/auth/reset-password-with-token')
      .send({ token, email: 'juliana.nutri@lmteam.com.br', newPassword: 'NovaSenhaSegura2026!' });
    expect(consumeRes.status).toBe(200);
    expect(consumeRes.body.success).toBe(true);
    expect(authUsersByEmail.get('juliana.nutri@lmteam.com.br')?.password).toBe('NovaSenhaSegura2026!');

    // Reusing the same token must fail (one-time use)
    const replayRes = await request(app)
      .post('/api/auth/reset-password-with-token')
      .send({ token, email: 'juliana.nutri@lmteam.com.br', newPassword: 'OutraSenha2026!' });
    expect(replayRes.status).toBe(400);
    expect(replayRes.body.error).toBe('INVALID_TOKEN');
  });
});
