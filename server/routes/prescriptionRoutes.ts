import { Router, type Response, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthenticatedRequest, AuthenticatedUser, FirestoreHelpers } from '../types';
import { formatZodError } from '../validation/schemas';

interface PrescriptionRoutesDeps {
  db: any;
  authenticateUser: RequestHandler;
  helpers: FirestoreHelpers;
}

type PrescriptionModality = 'workouts' | 'nutrition' | 'supplements' | 'all';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-.]{1,128}$/;
const SECRET_KEYS = new Set(['password', 'accessPassword', 'tempPassword']);

function isValidResourceId(id: string | undefined): id is string {
  return typeof id === 'string' && SAFE_ID_REGEX.test(id);
}

function hasForbiddenSecretFields(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== 'object' || depth > 5) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenSecretFields(item, depth + 1));
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.has(k)) return true;
    if (v && typeof v === 'object' && hasForbiddenSecretFields(v, depth + 1)) {
      return true;
    }
  }
  return false;
}

const nutritionPlanPayloadSchema = z
  .object({
    dailyTargetCalories: z.number().min(0).max(25000).optional(),
    dailyTargetProteinG: z.number().min(0).max(2000).optional(),
    dailyTargetCarbsG: z.number().min(0).max(3000).optional(),
    dailyTargetFatG: z.number().min(0).max(1500).optional(),
    waterIntakeLiters: z.number().min(0).max(25).optional(),
    meals: z.array(z.record(z.string(), z.any())).max(30, 'O plano alimentar suporta no máximo 30 refeições.'),
    athleteId: z.string().trim().max(128).optional()
  })
  .passthrough();

const workoutSplitsPayloadSchema = z
  .object({
    splits: z.array(z.record(z.string(), z.any())).max(30, 'A periodização suporta no máximo 30 divisões.'),
    athleteId: z.string().trim().max(128).optional()
  })
  .passthrough();

const supplementPayloadSchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    name: z.string().trim().min(1, 'Nome da fórmula/suplemento é obrigatório.').max(200).optional(),
    athleteId: z.string().trim().max(128).optional()
  })
  .passthrough();

async function canAccessAthletePrescription(
  actor: AuthenticatedUser,
  db: any,
  athleteId: string,
  modality: PrescriptionModality,
  isWrite: boolean
): Promise<boolean> {
  if (actor.isAdmin) return true;

  const isSelfAthlete = actor.uid === athleteId || actor.athleteId === athleteId;
  if (isSelfAthlete) {
    return !isWrite;
  }

  const isProfessional = actor.role === 'coach' || actor.role === 'nutritionist' || actor.role === 'doctor';
  if (!isProfessional) {
    return false;
  }

  if (isWrite) {
    if (modality === 'workouts' && actor.role !== 'coach') return false;
    if (modality === 'nutrition' && actor.role !== 'nutritionist') return false;
    if (modality === 'supplements' && actor.role !== 'doctor' && actor.role !== 'nutritionist') return false;
  }

  const assignedIds = new Set<string>(Array.isArray(actor.assignedAthleteIds) ? actor.assignedAthleteIds : []);
  if (assignedIds.has(athleteId)) {
    return true;
  }

  const athSnap = await db.collection('athletes').doc(athleteId).get();
  if (!athSnap.exists) {
    return false;
  }

  const ath = athSnap.data() || {};
  const actorIds = new Set<string>(
    [actor.uid, actor.prescriberId].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  );
  const inAssignedPrescribers =
    Array.isArray(ath.assignedPrescriberIds) &&
    ath.assignedPrescriberIds.some((pid: unknown) => typeof pid === 'string' && actorIds.has(pid));

  if (!isWrite || modality === 'all') {
    return (
      (typeof ath.coachId === 'string' && actorIds.has(ath.coachId)) ||
      (typeof ath.nutritionistId === 'string' && actorIds.has(ath.nutritionistId)) ||
      (typeof ath.doctorId === 'string' && actorIds.has(ath.doctorId)) ||
      inAssignedPrescribers
    );
  }

  if (modality === 'workouts') {
    return (typeof ath.coachId === 'string' && actorIds.has(ath.coachId)) || inAssignedPrescribers;
  }
  if (modality === 'nutrition') {
    return (typeof ath.nutritionistId === 'string' && actorIds.has(ath.nutritionistId)) || inAssignedPrescribers;
  }
  if (modality === 'supplements') {
    return (
      (typeof ath.doctorId === 'string' && actorIds.has(ath.doctorId)) ||
      (typeof ath.nutritionistId === 'string' && actorIds.has(ath.nutritionistId)) ||
      inAssignedPrescribers
    );
  }

  return false;
}

export function createPrescriptionRoutes({
  db,
  authenticateUser,
  helpers
}: PrescriptionRoutesDeps): Router {
  const router = Router();
  const { recordAuditLog } = helpers;

  router.get('/api/athletes/:athleteId/plans', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;

    if (!isValidResourceId(athleteId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta inválido.'
      });
    }

    try {
      const allowed = await canAccessAthletePrescription(actor, db, athleteId, 'all', false);
      if (!allowed) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Acesso negado às prescrições deste atleta.'
        });
      }

      const [nutritionSnap, workoutSnap, supplementsSnap] = await Promise.all([
        db.collection('prescriptions/nutrition/athletes').doc(athleteId).get(),
        db.collection('prescriptions/workouts/athletes').doc(athleteId).get(),
        db.collection(`prescriptions/supplements/athletes/${athleteId}/items`).get()
      ]);

      const nutritionData = nutritionSnap.exists ? nutritionSnap.data() : null;
      const nutritionPlan = nutritionData && Array.isArray(nutritionData.meals) ? nutritionData : null;

      const workoutData = workoutSnap.exists ? workoutSnap.data() : null;
      const workoutSplits = workoutData && Array.isArray(workoutData.splits)
        ? workoutData.splits
        : Array.isArray(workoutData)
          ? workoutData
          : [];

      const supplements: any[] = [];
      if (supplementsSnap && typeof supplementsSnap.forEach === 'function') {
        supplementsSnap.forEach((docSnap: any) => {
          const data = docSnap.data();
          if (data) {
            supplements.push({ id: docSnap.id, ...data });
          }
        });
      }

      return res.json({
        success: true,
        athleteId,
        nutritionPlan,
        workoutSplits,
        supplements
      });
    } catch (err: any) {
      console.error(`Error loading plans for athlete ${athleteId}:`, err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar prescrições do atleta no Firestore.'
      });
    }
  });

  router.put('/api/athletes/:athleteId/nutrition', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;

    if (!isValidResourceId(athleteId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta inválido.'
      });
    }

    if (hasForbiddenSecretFields(req.body)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Campos de senha não são permitidos em prescrições.'
      });
    }

    const parsed = nutritionPlanPayloadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Payload de plano nutricional inválido.'
      });
    }

    try {
      const allowed = await canAccessAthletePrescription(actor, db, athleteId, 'nutrition', true);
      if (!allowed) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores ou o Nutricionista vinculado podem alterar a dieta deste atleta.'
        });
      }

      const payloadToSave = {
        ...parsed.data,
        athleteId,
        updatedAt: new Date().toISOString()
      };

      await db.collection('prescriptions/nutrition/athletes').doc(athleteId).set(payloadToSave, { merge: true });

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'UPDATE_NUTRITION_PRESCRIPTION',
        resource: 'prescription',
        resourceId: athleteId,
        details: `Prescrição nutricional atualizada para o atleta ${athleteId} (${payloadToSave.meals.length} refeições).`,
        ip: req.ip
      });

      return res.json({
        success: true,
        athleteId,
        nutritionPlan: payloadToSave
      });
    } catch (err: any) {
      console.error(`Error saving nutrition plan for athlete ${athleteId}:`, err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao salvar prescrição nutricional no Firestore.'
      });
    }
  });

  router.put('/api/athletes/:athleteId/workouts', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;

    if (!isValidResourceId(athleteId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta inválido.'
      });
    }

    if (hasForbiddenSecretFields(req.body)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Campos de senha não são permitidos em prescrições.'
      });
    }

    const parsed = workoutSplitsPayloadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Payload de periodização de treino inválido.'
      });
    }

    try {
      const allowed = await canAccessAthletePrescription(actor, db, athleteId, 'workouts', true);
      if (!allowed) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores ou o Treinador vinculado podem alterar os treinos deste atleta.'
        });
      }

      const payloadToSave = {
        ...parsed.data,
        athleteId,
        updatedAt: new Date().toISOString()
      };

      await db.collection('prescriptions/workouts/athletes').doc(athleteId).set(payloadToSave, { merge: true });

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'UPDATE_WORKOUT_PRESCRIPTION',
        resource: 'prescription',
        resourceId: athleteId,
        details: `Prescrição de treino atualizada para o atleta ${athleteId} (${payloadToSave.splits.length} divisões).`,
        ip: req.ip
      });

      return res.json({
        success: true,
        athleteId,
        workoutSplits: payloadToSave.splits
      });
    } catch (err: any) {
      console.error(`Error saving workout splits for athlete ${athleteId}:`, err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao salvar prescrição de treino no Firestore.'
      });
    }
  });

  router.put('/api/athletes/:athleteId/supplements/:itemId', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;
    const itemId = Array.isArray(req.params.itemId) ? req.params.itemId[0] : req.params.itemId;

    if (!isValidResourceId(athleteId) || !isValidResourceId(itemId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta ou suplemento inválido.'
      });
    }

    if (hasForbiddenSecretFields(req.body)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Campos de senha não são permitidos em prescrições.'
      });
    }

    const parsed = supplementPayloadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Payload de suplementação inválido.'
      });
    }

    try {
      const allowed = await canAccessAthletePrescription(actor, db, athleteId, 'supplements', true);
      if (!allowed) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores, Médicos ou Nutricionistas vinculados podem prescrever suplementos para este atleta.'
        });
      }

      const payloadToSave = {
        ...parsed.data,
        id: itemId,
        athleteId,
        updatedAt: new Date().toISOString()
      };

      await db
        .collection(`prescriptions/supplements/athletes/${athleteId}/items`)
        .doc(itemId)
        .set(payloadToSave, { merge: true });

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'UPSERT_SUPPLEMENT_PRESCRIPTION',
        resource: 'prescription',
        resourceId: `${athleteId}/${itemId}`,
        details: `Suplemento/protocolo ${itemId} salvo para o atleta ${athleteId}.`,
        ip: req.ip
      });

      return res.json({
        success: true,
        athleteId,
        supplement: payloadToSave
      });
    } catch (err: any) {
      console.error(`Error saving supplement ${itemId} for athlete ${athleteId}:`, err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao salvar suplemento/protocolo no Firestore.'
      });
    }
  });

  router.delete('/api/athletes/:athleteId/supplements/:itemId', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;
    const itemId = Array.isArray(req.params.itemId) ? req.params.itemId[0] : req.params.itemId;

    if (!isValidResourceId(athleteId) || !isValidResourceId(itemId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta ou suplemento inválido.'
      });
    }

    try {
      const allowed = await canAccessAthletePrescription(actor, db, athleteId, 'supplements', true);
      if (!allowed) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores, Médicos ou Nutricionistas vinculados podem remover suplementos deste atleta.'
        });
      }

      await db.collection(`prescriptions/supplements/athletes/${athleteId}/items`).doc(itemId).delete();

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'DELETE_SUPPLEMENT_PRESCRIPTION',
        resource: 'prescription',
        resourceId: `${athleteId}/${itemId}`,
        details: `Suplemento/protocolo ${itemId} removido do atleta ${athleteId}.`,
        ip: req.ip
      });

      return res.json({
        success: true,
        athleteId,
        deletedId: itemId
      });
    } catch (err: any) {
      console.error(`Error deleting supplement ${itemId} for athlete ${athleteId}:`, err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao remover suplemento/protocolo no Firestore.'
      });
    }
  });

  return router;
}
