import type { NextFunction, Response } from 'express';
import { evaluateAuthorization } from '../../src/services/userSecurity';
import type { AuthenticatedRequest } from '../types';

export function createAuthMiddleware(db: any, authService: any) {
  return async function authenticateUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'UNAUTHENTICATED',
        message: 'Token de autenticação Firebase ausente ou inválido.'
      });
    }

    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      return res.status(401).json({
        error: 'UNAUTHENTICATED',
        message: 'Token de autenticação Firebase ausente ou inválido.'
      });
    }

    let decodedToken: any;
    try {
      decodedToken = await authService.verifyIdToken(idToken);
    } catch (_err: any) {
      return res.status(401).json({
        error: 'INVALID_TOKEN',
        message: 'Sessão expirada ou token de autenticação inválido.'
      });
    }

    const uid = decodedToken.uid;
    const email = (decodedToken.email || '').toLowerCase().trim();

    let userDocData: any = null;
    let isAdminDoc: boolean;
    try {
      const [userDocSnap, adminDocSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('admins').doc(uid).get()
      ]);
      if (userDocSnap.exists) {
        userDocData = userDocSnap.data();
      }
      isAdminDoc = Boolean(adminDocSnap.exists);
    } catch (dbErr: any) {
      console.error('[AUTH] Firestore unavailable during credential lookup:', dbErr?.message || dbErr);
      return res.status(503).json({
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha de comunicação com o Firestore ao validar credenciais do usuário.'
      });
    }

    const authEvaluation = evaluateAuthorization({
      uid,
      email,
      adminDocExists: isAdminDoc,
      userDoc: userDocData,
      tokenClaims: decodedToken
    });

    req.user = {
      uid,
      email,
      role: authEvaluation.role,
      isAdmin: authEvaluation.isAdmin,
      isMaster: authEvaluation.isMaster,
      athleteId: userDocData?.athleteId,
      prescriberId: userDocData?.prescriberId,
      assignedAthleteIds: Array.isArray(userDocData?.assignedAthleteIds) ? userDocData.assignedAthleteIds : []
    };

    return next();
  };
}
