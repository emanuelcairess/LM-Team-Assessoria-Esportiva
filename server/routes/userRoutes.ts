import { Router, type Response, type RequestHandler } from 'express';
import {
  sanitizeUserEntity,
  validateUserProfileUpdate,
  validateUserSelfRegistration
} from '../../src/services/userSecurity';
import { projectPublicPrescriber } from '../lib/helpers';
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
