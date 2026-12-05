import { Router, type Response, type RequestHandler } from 'express';
import {
  sanitizeUserEntity,
  validateUserProfileUpdate,
  validateUserSelfRegistration
} from '../../src/services/userSecurity';
import { isLinkedProfessionalForAthlete, projectPublicPrescriber } from '../lib/helpers';
import type { AuthenticatedRequest, FirestoreHelpers } from '../types';

interface UserRoutesDeps {
  db: any;
  authenticateUser: RequestHandler;
  helpers: FirestoreHelpers;
}

export function createUserRoutes({ db, authenticateUser, helpers }: UserRoutesDeps): Router {
  const router = Router();
  const { recordAuditLog } = helpers;

  router.get('/api/prescribers', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    try {
      const snap = await db.collection('prescribers').get();
      const prescribers: any[] = [];
      snap.forEach((docSnap: any) => {
        const sanitized = sanitizeUserEntity({ ...docSnap.data(), id: docSnap.id });
        if (actor.isAdmin || ['coach', 'nutritionist', 'doctor'].includes(actor.role)) {
          prescribers.push(sanitized);
        } else {
          // Athletes only receive clinical/public projection (no personal phone, email or birthDate)
          prescribers.push(projectPublicPrescriber(sanitized));
        }
      });
      res.json({ success: true, prescribers });
    } catch (err: any) {
      console.error('Error reading /api/prescribers:', err?.message || err);
      res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar equipe técnica no Firestore.'
      });
    }
  });

  router.get('/api/exercises', authenticateUser, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const snap = await db.collection('exercises').get();
      const exercises: any[] = [];
      snap.forEach((d: any) => exercises.push({ ...d.data(), id: d.id }));
      res.json({ success: true, exercises });
    } catch (err: any) {
      console.error('Error reading /api/exercises:', err?.message || err);
      res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar banco de exercícios no Firestore.'
      });
    }
  });

  router.get('/api/athletes', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const normalizeAthlete = (docId: string, raw: Record<string, any>) => {
      const sanitized: Record<string, any> = sanitizeUserEntity({ ...raw, id: raw.id || docId });
      if (sanitized.status === 'SYNCED') {
        sanitized.status = 'Ativo';
      }
      return sanitized;
    };

    try {
      const snap = await db.collection('athletes').get();
      const athletes: any[] = [];
      const actorIds = new Set<string>(
        [actor.uid, actor.prescriberId].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      );
      const assignedIds = new Set<string>(Array.isArray(actor.assignedAthleteIds) ? actor.assignedAthleteIds : []);

      snap.forEach((docSnap: any) => {
        const raw = docSnap.data() || {};
        const docId = raw.id || docSnap.id;

        if (actor.isAdmin) {
          athletes.push(normalizeAthlete(docSnap.id, raw));
          return;
        }

        if (['coach', 'nutritionist', 'doctor'].includes(actor.role)) {
          const isLinked =
            assignedIds.has(docId) ||
            assignedIds.has(docSnap.id) ||
            (typeof raw.coachId === 'string' && actorIds.has(raw.coachId)) ||
            (typeof raw.nutritionistId === 'string' && actorIds.has(raw.nutritionistId)) ||
            (typeof raw.doctorId === 'string' && actorIds.has(raw.doctorId)) ||
            (Array.isArray(raw.assignedPrescriberIds) &&
              raw.assignedPrescriberIds.some((pid: unknown) => typeof pid === 'string' && actorIds.has(pid)));
          if (isLinked) {
            athletes.push(normalizeAthlete(docSnap.id, raw));
          }
          return;
        }

        const isSelf =
          docSnap.id === actor.uid ||
          docId === actor.uid ||
          (actor.athleteId && (docSnap.id === actor.athleteId || docId === actor.athleteId)) ||
          (typeof raw.firebaseUid === 'string' && raw.firebaseUid === actor.uid);
        if (isSelf) {
          athletes.push(normalizeAthlete(docSnap.id, raw));
        }
      });

      res.json({ success: true, athletes });
    } catch (err: any) {
      console.error('Error reading /api/athletes:', err?.message || err);
      res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar atletas no Firestore.'
      });
    }
  });

  router.put('/api/athletes/:athleteId', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    const athleteId = Array.isArray(req.params.athleteId) ? req.params.athleteId[0] : req.params.athleteId;

    if (!athleteId || !/^[a-zA-Z0-9_\-.]{1,128}$/.test(athleteId)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Identificador de atleta inválido.'
      });
    }

    const rawBody = req.body && typeof req.body === 'object' ? req.body : {};
    const secretKeys = new Set(['password', 'accessPassword', 'tempPassword']);
    const hasSecretKey = (val: unknown, depth = 0): boolean => {
      if (!val || typeof val !== 'object' || depth > 5) return false;
      if (Array.isArray(val)) return val.some((item) => hasSecretKey(item, depth + 1));
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (secretKeys.has(k)) return true;
        if (v && typeof v === 'object' && hasSecretKey(v, depth + 1)) return true;
      }
      return false;
    };

    if (hasSecretKey(rawBody)) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'Campos de senha em texto plano não são permitidos no cadastro de atletas.'
      });
    }

    try {
      const athRef = db.collection('athletes').doc(athleteId);
      const existingSnap = await athRef.get();
      const existingData = existingSnap.exists ? existingSnap.data() || {} : {};

      if (!actor.isAdmin && !actor.isMaster) {
        if (actor.role === 'coach') {
          if (existingSnap.exists && !isLinkedProfessionalForAthlete(actor, existingData, athleteId)) {
            return res.status(403).json({
              error: 'FORBIDDEN',
              message: 'Treinadores só podem atualizar cadastros de alunos vinculados.'
            });
          }
        } else if (actor.role === 'nutritionist' || actor.role === 'doctor') {
          if (!existingSnap.exists || !isLinkedProfessionalForAthlete(actor, existingData, athleteId)) {
            return res.status(403).json({
              error: 'FORBIDDEN',
              message: 'Profissional sem vínculo autorizado para alterar este atleta.'
            });
          }
        } else {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Acesso negado para cadastrar ou editar alunos.'
          });
        }
      }

      const merged = {
        ...existingData,
        ...rawBody,
        id: athleteId
      };
      if (!actor.isAdmin && actor.role === 'coach' && !existingSnap.exists && !merged.coachId) {
        merged.coachId = actor.uid;
      }

      const sanitized = sanitizeUserEntity(merged);
      if (sanitized.status === 'SYNCED' || !sanitized.status) {
        sanitized.status = existingData.status === 'SYNCED' ? 'Ativo' : existingData.status || 'Ativo';
      }
      sanitized.updatedAt = Date.now();

      await athRef.set(sanitized, { merge: true });

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'UPSERT_ATHLETE',
        resource: 'athlete',
        resourceId: athleteId,
        details: `Cadastro do atleta ${sanitized.name || athleteId} salvo via backend.`,
        changes: sanitized,
        ip: req.ip
      });

      return res.json({
        success: true,
        athlete: sanitized
      });
    } catch (err: any) {
      console.error('Error saving /api/athletes/:athleteId:', err?.message || err);
      return res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao persistir cadastro do atleta no Firestore.'
      });
    }
  });

  router.post('/api/users/self-register', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    const payload = req.body || {};

    const validation = validateUserSelfRegistration(payload, caller.uid);
    if (!validation.isValid || !validation.sanitizedData) {
      return res.status(403).json({
        error: validation.code || 'FORBIDDEN',
        message: validation.error || 'Tentativa de autocadastro inválida ou não autorizada.'
      });
    }

    try {
      const existingSnap = await db.collection('users').doc(caller.uid).get();
      if (existingSnap.exists) {
        return res.status(409).json({
          error: 'CONFLICT',
          message: 'Perfil de usuário já cadastrado. Utilize a rota de atualização.'
        });
      }

      await db.collection('users').doc(caller.uid).set(validation.sanitizedData, { merge: true });

      await recordAuditLog({
        actorUid: caller.uid,
        actorEmail: caller.email,
        action: 'SELF_REGISTER_USER',
        resource: 'user',
        resourceId: caller.uid,
        details: `Autocadastro seguro de aluno concluído para ${caller.email || caller.uid}.`,
        changes: validation.sanitizedData,
        ip: req.ip
      });

      res.status(201).json({
        success: true,
        message: 'Cadastro de usuário realizado com sucesso.',
        user: validation.sanitizedData
      });
    } catch (err: any) {
      console.error('Error during self-registration:', err?.message || err);
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'Erro ao registrar perfil de usuário.'
      });
    }
  });

  const handleProfileUpdate = async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    const targetUid = req.params.uid || caller.uid;

    try {
      const existingSnap = await db.collection('users').doc(targetUid).get();
      const existingData = existingSnap.exists ? existingSnap.data() : {};

      const validation = validateUserProfileUpdate(req.body || {}, caller.uid, targetUid, {
        isCallerAdmin: caller.isAdmin,
        existingUserData: existingData
      });

      if (!validation.isValid || !validation.sanitizedData) {
        return res.status(403).json({
          error: validation.code || 'FORBIDDEN',
          message: validation.error || 'Atualização não autorizada.'
        });
      }

      await db.collection('users').doc(targetUid).set(validation.sanitizedData, { merge: true });

      await recordAuditLog({
        actorUid: caller.uid,
        actorEmail: caller.email,
        action: 'UPDATE_USER_PROFILE',
        resource: 'user',
        resourceId: targetUid,
        details: `Perfil de usuário ${targetUid} atualizado por ${caller.email || caller.uid}.`,
        changes: validation.sanitizedData,
        ip: req.ip
      });

      res.json({
        success: true,
        message: 'Perfil atualizado com sucesso.',
        profile: sanitizeUserEntity({ ...existingData, ...validation.sanitizedData })
      });
    } catch (err: any) {
      console.error('Error updating user profile:', err?.message || err);
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'Erro ao atualizar perfil do usuário.'
      });
    }
  };

  router.put('/api/users/profile', authenticateUser, handleProfileUpdate);
  router.put('/api/users/:uid', authenticateUser, handleProfileUpdate);

  return router;
}
