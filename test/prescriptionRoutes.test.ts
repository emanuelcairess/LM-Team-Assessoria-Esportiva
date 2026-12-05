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
    email: 'admin@lmteam.com.br'
  });

  await mockDb.collection('users').doc('athlete_1').set({
    id: 'athlete_1',
    email: 'atleta1@lmteam.com.br',
    name: 'Atleta 1',
    role: 'athlete',
    athleteId: 'ath-01',
    status: 'Ativo'
  });

  await mockDb.collection('users').doc('coach_linked').set({
    id: 'coach_linked',
    email: 'coach1@lmteam.com.br',
    name: 'Coach Vinculado',
    role: 'coach',
    prescriberId: 'presc-coach-1',
    assignedAthleteIds: ['ath-01'],
    status: 'Ativo'
  });

  await mockDb.collection('users').doc('coach_unlinked').set({
    id: 'coach_unlinked',
    email: 'coach2@lmteam.com.br',
    name: 'Coach Não Vinculado',
    role: 'coach',
    prescriberId: 'presc-coach-2',
    assignedAthleteIds: [],
    status: 'Ativo'
  });

  await mockDb.collection('athletes').doc('ath-01').set({
    id: 'ath-01',
    name: 'Atleta 01',
    coachId: 'coach_linked',
    status: 'Ativo'
  });
  await mockDb.collection('athletes').doc('ath-02').set({
    id: 'ath-02',
    name: 'Atleta 02',
    coachId: 'other_coach',
    status: 'Ativo'
  });

  const mockAuth = {
    async verifyIdToken(token: string) {
      if (token === 'token_admin') return { uid: 'admin_1', email: 'admin@lmteam.com.br', admin: true, role: 'admin' };
      if (token === 'token_athlete_1') return { uid: 'athlete_1', email: 'atleta1@lmteam.com.br' };
      if (token === 'token_coach_linked') return { uid: 'coach_linked', email: 'coach1@lmteam.com.br' };
      if (token === 'token_coach_unlinked') return { uid: 'coach_unlinked', email: 'coach2@lmteam.com.br' };
      throw new Error('INVALID_TOKEN');
    }
  };

  app = createExpressApp({ db: mockDb, auth: mockAuth });
});

describe('Rotas Autenticadas e RBAC de Prescrições (/api/athletes/:athleteId/*)', () => {
  it('exige autenticação (401 UNAUTHENTICATED) sem Bearer token', async () => {
    const res = await request(app).get('/api/athletes/ath-01/plans');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('UNAUTHENTICATED');
  });

  it('rejeita identificadores inválidos e campos de senha no payload com 400 BAD_REQUEST', async () => {
    const invalidIdRes = await request(app)
      .get('/api/athletes/invalid$id/plans')
      .set('Authorization', 'Bearer token_admin');
    expect(invalidIdRes.status).toBe(400);
    expect(invalidIdRes.body.error).toBe('BAD_REQUEST');

    const secretFieldRes = await request(app)
      .put('/api/athletes/ath-01/nutrition')
      .set('Authorization', 'Bearer token_admin')
      .send({
        meals: [],
        accessPassword: 'leak'
      });
    expect(secretFieldRes.status).toBe(400);
    expect(secretFieldRes.body.error).toBe('BAD_REQUEST');
  });

  it('Admin grava dieta, treinos e suplementos (200) com auditoria e lê via GET /plans', async () => {
    const nutRes = await request(app)
      .put('/api/athletes/ath-01/nutrition')
      .set('Authorization', 'Bearer token_admin')
      .send({
        dailyTargetCalories: 2600,
        dailyTargetProteinG: 190,
        meals: [{ id: 'meal-1', name: 'Café da Manhã' }]
      });
    expect(nutRes.status).toBe(200);
    expect(nutRes.body.success).toBe(true);
    expect(nutRes.body.nutritionPlan.meals).toHaveLength(1);

    const workoutRes = await request(app)
      .put('/api/athletes/ath-01/workouts')
      .set('Authorization', 'Bearer token_admin')
      .send({
        splits: [{ id: 'split-a', code: 'Treino A' }]
      });
    expect(workoutRes.status).toBe(200);
    expect(workoutRes.body.workoutSplits).toHaveLength(1);

    const supPutRes = await request(app)
      .put('/api/athletes/ath-01/supplements/sup-1')
      .set('Authorization', 'Bearer token_admin')
      .send({
        id: 'sup-1',
        name: 'Creatina 5g'
      });
    expect(supPutRes.status).toBe(200);
    expect(supPutRes.body.supplement.name).toBe('Creatina 5g');

    const getRes = await request(app)
      .get('/api/athletes/ath-01/plans')
      .set('Authorization', 'Bearer token_admin');
    expect(getRes.status).toBe(200);
    expect(getRes.body.nutritionPlan.meals).toHaveLength(1);
    expect(getRes.body.workoutSplits).toHaveLength(1);
    expect(getRes.body.supplements).toHaveLength(1);

    const supDelRes = await request(app)
      .delete('/api/athletes/ath-01/supplements/sup-1')
      .set('Authorization', 'Bearer token_admin');
    expect(supDelRes.status).toBe(200);
    expect(supDelRes.body.deletedId).toBe('sup-1');

    const getAfterDel = await request(app)
      .get('/api/athletes/ath-01/plans')
      .set('Authorization', 'Bearer token_admin');
    expect(getAfterDel.status).toBe(200);
    expect(getAfterDel.body.supplements).toHaveLength(0);
    expect(mockDb.collections.get('audit_logs')?.size).toBeGreaterThanOrEqual(4);
  });

  it('Atleta dono lê seus próprios planos (200), mas é bloqueado ao ler outro atleta ou escrever (403)', async () => {
    const ownGet = await request(app)
      .get('/api/athletes/ath-01/plans')
      .set('Authorization', 'Bearer token_athlete_1');
    expect(ownGet.status).toBe(200);
    expect(ownGet.body.nutritionPlan.meals).toHaveLength(1);

    const otherGet = await request(app)
      .get('/api/athletes/ath-02/plans')
      .set('Authorization', 'Bearer token_athlete_1');
    expect(otherGet.status).toBe(403);
    expect(otherGet.body.error).toBe('FORBIDDEN');

    const ownWrite = await request(app)
      .put('/api/athletes/ath-01/workouts')
      .set('Authorization', 'Bearer token_athlete_1')
      .send({ splits: [] });
    expect(ownWrite.status).toBe(403);
    expect(ownWrite.body.error).toBe('FORBIDDEN');
  });

  it('Coach vinculado grava treinos (200), não grava nutrição (403), e Coach não vinculado recebe 403 ao ler', async () => {
    const linkedWorkoutWrite = await request(app)
      .put('/api/athletes/ath-01/workouts')
      .set('Authorization', 'Bearer token_coach_linked')
      .send({ splits: [{ id: 'split-b', code: 'Treino B' }] });
    expect(linkedWorkoutWrite.status).toBe(200);

    const linkedNutritionWrite = await request(app)
      .put('/api/athletes/ath-01/nutrition')
      .set('Authorization', 'Bearer token_coach_linked')
      .send({ meals: [] });
    expect(linkedNutritionWrite.status).toBe(403);

    const unlinkedRead = await request(app)
      .get('/api/athletes/ath-01/plans')
      .set('Authorization', 'Bearer token_coach_unlinked');
    expect(unlinkedRead.status).toBe(403);
  });
});
