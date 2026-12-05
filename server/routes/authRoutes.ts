import crypto from 'crypto';
import { Router, type Request, type Response, type RequestHandler } from 'express';
import { sanitizeUserEntity, validateAccountStatus, validateAuthorizedProfile } from '../../src/services/userSecurity';
import { extractLocalBrazilianDigits } from '../../src/utils/whatsappInvite';
import { mapRoleTypeToSystemRole, sha256Hex } from '../lib/helpers';
import type { AuthenticatedRequest, FirestoreHelpers } from '../types';
import {
  changeMyPasswordSchema,
  formatZodError,
  requestPasswordResetSchema,
  resetPasswordWithTokenSchema,
  validateSessionSchema,
  verifyResetTokenSchema
} from '../validation/schemas';

interface AuthRoutesDeps {
  db: any;
  authService: any;
  identityToolkitFn: (endpoint: string, payload: Record<string, any>) => Promise<any>;
  authenticateUser: RequestHandler;
  helpers: FirestoreHelpers;
}

export function createAuthRoutes({
  db,
  authService,
  identityToolkitFn,
  authenticateUser,
  helpers
}: AuthRoutesDeps): Router {
  const router = Router();
  const { findDocByUidOrEmail, recordAuditLog } = helpers;

  router.get('/api/auth/me', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    try {
      const userSnap = await db.collection('users').doc(user.uid).get();
      let profileData: any = userSnap.exists ? userSnap.data() : null;

      if (!profileData) {
        const matchedPresc = await findDocByUidOrEmail('prescribers', user.uid, user.email);
        if (matchedPresc) {
          const mappedRole = mapRoleTypeToSystemRole(matchedPresc.roleType, Boolean(matchedPresc.isAdmin));
          profileData = {
            id: user.uid,
            email: matchedPresc.email,
            name: matchedPresc.name,
            role: mappedRole,
            prescriberId: matchedPresc.id,
            isAdmin: Boolean(matchedPresc.isAdmin),
            isMaster: Boolean(matchedPresc.isMaster),
            status: matchedPresc.status || 'Ativo',
            updatedAt: new Date().toISOString()
          };
          await db.collection('users').doc(user.uid).set(sanitizeUserEntity(profileData), { merge: true });
        }
      }

      if (!profileData) {
        const matchedAth = await findDocByUidOrEmail('athletes', user.uid, user.email);
        if (matchedAth) {
          profileData = {
            id: user.uid,
            email: matchedAth.email || user.email || '',
            name: matchedAth.name,
            role: 'athlete',
            athleteId: matchedAth.id,
            isAdmin: false,
            isMaster: false,
            status: matchedAth.status || 'Ativo',
            updatedAt: new Date().toISOString()
          };
          await db.collection('users').doc(user.uid).set(sanitizeUserEntity(profileData), { merge: true });
        }
      }

      if (!profileData) {
        return res.status(403).json({
          error: 'PROFILE_ABSENT',
          message: 'Cadastro ausente no sistema. O acesso só é liberado para perfis previamente autorizados pela equipe.'
        });
      }

      if (profileData.role === 'athlete' && profileData.athleteId) {
        const athSnap = await db.collection('athletes').doc(profileData.athleteId).get();
        if (athSnap.exists) {
          const athData = athSnap.data() || {};
          profileData = {
            ...athData,
            ...profileData,
            id: profileData.athleteId,
            firebaseUid: user.uid,
            status:
              profileData.status === 'SYNCED'
                ? 'Ativo'
                : profileData.status || (athData.status === 'SYNCED' ? 'Ativo' : athData.status) || 'Ativo'
          };
        }
      }

      const statusCheck = validateAccountStatus(profileData.status);
      if (!statusCheck.isValid) {
        return res.status(403).json({
          error: 'ACCOUNT_INACTIVE',
          message: statusCheck.error || 'Sua conta está inativa ou suspensa. Contate a administração.'
        });
      }

      res.json({
        success: true,
        user: {
          ...user,
          role: profileData.role || user.role,
          isAdmin: user.isAdmin || Boolean(profileData.isAdmin),
          isMaster: user.isMaster || Boolean(profileData.isMaster),
          athleteId: profileData.athleteId || user.athleteId,
          prescriberId: profileData.prescriberId || user.prescriberId,
          profile: sanitizeUserEntity(profileData)
        }
      });
    } catch (err: any) {
      console.error('Explicit error in /api/auth/me:', err?.message || err);
      res.status(503).json({
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao verificar perfil no Firestore.'
      });
    }
  });

  router.post('/api/auth/validate-session', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const user = req.user!;
    const parsed = validateSessionSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Parâmetros de validação de sessão inválidos.'
      });
    }
    const { portalArea } = parsed.data;

    try {
      const snap = await db.collection('users').doc(user.uid).get();
      let profileData: any = snap.exists ? snap.data() : null;

      if (!profileData) {
        profileData = await findDocByUidOrEmail('prescribers', user.uid, user.email);
      }
      if (!profileData) {
        profileData = await findDocByUidOrEmail('athletes', user.uid, user.email);
      }

      const validation = validateAuthorizedProfile(
        profileData,
        portalArea || (user.isAdmin ? 'prescriber' : 'athlete')
      );
      if (!validation.isValid) {
        return res.status(403).json({
          error: validation.code || 'UNAUTHORIZED_PROFILE',
          message: validation.error || 'Acesso não autorizado.'
        });
      }

      res.json({
        success: true,
        user,
        profile: sanitizeUserEntity(profileData)
      });
    } catch (err: any) {
      console.error('Explicit error in /api/auth/validate-session:', err?.message || err);
      res.status(503).json({
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao validar sessão com Firestore.'
      });
    }
  });

  router.post('/api/auth/change-my-password', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    const parsed = changeMyPasswordSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'A nova senha deve conter no mínimo 6 caracteres.'
      });
    }

    const cleanPassword = parsed.data.newPassword;

    try {
      await authService.updateUser(caller.uid, { password: cleanPassword });

      const nowIso = new Date().toISOString();
      await db.collection('users').doc(caller.uid).set(
        {
          passwordChangedAt: nowIso,
          requiresPasswordChange: false,
          updatedAt: nowIso
        },
        { merge: true }
      );

      if (caller.athleteId) {
        await db.collection('athletes').doc(caller.athleteId).set(
          { passwordChangedAt: nowIso, updatedAt: Date.now() },
          { merge: true }
        );
      }

      if (caller.prescriberId) {
        await db.collection('prescribers').doc(caller.prescriberId).set(
          { passwordChangedAt: nowIso, updatedAt: nowIso },
          { merge: true }
        );
      }

      await recordAuditLog({
        actorUid: caller.uid,
        actorEmail: caller.email,
        action: 'CHANGE_SELF_PASSWORD',
        resource: 'user',
        resourceId: caller.uid,
        details: `Usuário ${caller.email || caller.uid} alterou sua própria senha no Firebase Auth.`,
        ip: req.ip
      });

      res.json({
        success: true,
        message: 'Sua senha de acesso foi alterada no Firebase Auth com sucesso!'
      });
    } catch (err: any) {
      console.error('Error in /api/auth/change-my-password:', err?.message || err);
      res.status(500).json({
        error: 'SERVER_ERROR',
        message: 'Erro ao alterar senha no Firebase Auth.'
      });
    }
  });

  // Public: Request Password Reset via Official Email (NEVER leaks resetLink)
  router.post('/api/auth/request-password-reset', async (req: Request, res: Response) => {
    const parsed = requestPasswordResetSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'INVALID_EMAIL', message: 'Informe um e-mail válido.' });
    }
    const targetEmail = parsed.data.email;

    try {
      let emailDispatched = false;
      try {
        await identityToolkitFn('accounts:sendOobCode', {
          requestType: 'PASSWORD_RESET',
          email: targetEmail
        });
        emailDispatched = true;
      } catch (oobErr: any) {
        // Deliberately swallow user-not-found style errors to prevent account enumeration
        console.warn('[AUTH] Notice sending OOB password reset email:', oobErr?.message || oobErr);
      }

      await recordAuditLog({
        actorUid: 'public-reset-request',
        actorEmail: targetEmail,
        action: 'PASSWORD_RESET_REQUEST',
        resource: 'user',
        resourceId: targetEmail,
        details: `Solicitação de redefinição de senha via e-mail oficial para ${targetEmail}.`,
        changes: { emailDispatched },
        ip: req.ip
      });

      res.json({
        success: true,
        message:
          'Se o e-mail estiver cadastrado no sistema, as instruções oficiais de redefinição foram enviadas. Verifique sua caixa de entrada e a pasta de Spam.'
      });
    } catch (err: any) {
      console.error('Explicit error in password reset request:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PASSWORD_RESET_FAILED',
        message: 'Falha ao processar solicitação de recuperação de senha.'
      });
    }
  });

  // Public (Rate-Limited): Verify Direct Reset Token against Firestore hash
  router.post('/api/auth/verify-reset-token', async (req: Request, res: Response) => {
    const parsed = verifyResetTokenSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ valid: false, error: 'Token e e-mail são obrigatórios.' });
    }
    const { token, email: cleanEmail } = parsed.data;

    try {
      const tokenHash = sha256Hex(token);
      const snap = await db.collection('password_reset_tokens').doc(tokenHash).get();
      if (!snap.exists) {
        return res.status(400).json({ valid: false, error: 'Token de redefinição inválido.' });
      }
      const tokenData = snap.data();
      if (!tokenData || tokenData.consumed || tokenData.email?.toLowerCase() !== cleanEmail) {
        return res.status(400).json({ valid: false, error: 'Token de redefinição inválido ou já utilizado.' });
      }
      if (Date.now() > tokenData.expiresAt) {
        return res.status(400).json({ valid: false, error: 'Token de redefinição expirado.' });
      }

      res.json({ valid: true, email: cleanEmail });
    } catch (err: any) {
      console.error('Error verifying reset token:', err?.message || err);
      res.status(503).json({ valid: false, error: 'Falha ao validar token de redefinição.' });
    }
  });

  // Public (Rate-Limited): Complete Password Reset with Persisted One-Time Token
  router.post('/api/auth/reset-password-with-token', async (req: Request, res: Response) => {
    const parsed = resetPasswordWithTokenSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_REQUEST',
        message: 'Token, e-mail e nova senha (mínimo de 6 caracteres) são obrigatórios.'
      });
    }
    const { token, email: cleanEmail, newPassword } = parsed.data;

    try {
      const tokenHash = sha256Hex(token);
      const tokenRef = db.collection('password_reset_tokens').doc(tokenHash);
      const snap = await tokenRef.get();

      if (!snap.exists) {
        return res.status(400).json({
          error: 'INVALID_TOKEN',
          message: 'Link de redefinição inválido ou não encontrado. Solicite um novo link.'
        });
      }

      const tokenData = snap.data();
      if (!tokenData || tokenData.consumed || tokenData.email?.toLowerCase() !== cleanEmail) {
        return res.status(400).json({
          error: 'INVALID_TOKEN',
          message: 'Link de redefinição inválido ou já utilizado.'
        });
      }

      if (Date.now() > tokenData.expiresAt) {
        await tokenRef.set({ consumed: true, expiredAtCheck: new Date().toISOString() }, { merge: true });
        return res.status(400).json({
          error: 'TOKEN_EXPIRED',
          message: 'Este link de redefinição expirou. Solicite um novo link ao administrador.'
        });
      }

      let userRecord: any = null;
      try {
        userRecord = await authService.getUserByEmail(cleanEmail);
        await authService.updateUser(userRecord.uid, { password: newPassword });
      } catch (authErr: any) {
        if (authErr?.code === 'auth/user-not-found' && typeof authService.createUser === 'function') {
          userRecord = await authService.createUser({
            email: cleanEmail,
            password: newPassword,
            displayName: tokenData.targetName || undefined,
            emailVerified: true
          });
        } else {
          throw authErr;
        }
      }

      const nowIso = new Date().toISOString();
      await tokenRef.set({ consumed: true, consumedAt: nowIso }, { merge: true });

      const isAthleteReset =
        tokenData.userType === 'athlete' || cleanEmail.endsWith('@athlete.lmteam.com');

      if (isAthleteReset) {
        let matchedAth: Record<string, any> | null = null;
        if (tokenData.targetId) {
          const athSnap = await db.collection('athletes').doc(tokenData.targetId).get();
          if (athSnap.exists) {
            matchedAth = { ...athSnap.data(), id: athSnap.id };
          }
        }
        if (!matchedAth) {
          matchedAth = await findDocByUidOrEmail('athletes', userRecord.uid, cleanEmail);
        }
        if (!matchedAth && tokenData.phone) {
          const allAthSnap = await db.collection('athletes').get();
          allAthSnap?.forEach((docSnap: any) => {
            if (matchedAth) return;
            const d = docSnap.data() || {};
            if (extractLocalBrazilianDigits(d.phone) === tokenData.phone) {
              matchedAth = { ...d, id: docSnap.id };
            }
          });
        }

        const resolvedAthleteId = matchedAth?.id || tokenData.targetId || userRecord.uid;
        if (matchedAth) {
          await db.collection('athletes').doc(matchedAth.id).set(
            {
              firebaseUid: userRecord.uid,
              passwordChangedAt: nowIso,
              updatedAt: Date.now()
            },
            { merge: true }
          );
        }

        const rawAthStatus = matchedAth?.status;
        const normalizedAthStatus = rawAthStatus === 'SYNCED' ? 'Ativo' : rawAthStatus || 'Ativo';

        await db.collection('users').doc(userRecord.uid).set(
          {
            id: userRecord.uid,
            email: cleanEmail,
            name: matchedAth?.name || tokenData.targetName || 'Atleta',
            role: 'athlete',
            athleteId: resolvedAthleteId,
            phone: matchedAth?.phone || tokenData.phone || '',
            status: normalizedAthStatus,
            passwordChangedAt: nowIso,
            requiresPasswordChange: false,
            updatedAt: nowIso
          },
          { merge: true }
        );

        if (typeof authService.setCustomUserClaims === 'function') {
          const adminCheckSnap = await db.collection('admins').doc(userRecord.uid).get();
          if (!adminCheckSnap.exists) {
            await authService.setCustomUserClaims(userRecord.uid, {
              role: 'athlete',
              admin: false,
              isMaster: false
            });
          }
        }
      } else {
        let matchedPresc: Record<string, any> | null = null;
        if (tokenData.targetId) {
          const pSnap = await db.collection('prescribers').doc(tokenData.targetId).get();
          if (pSnap.exists) {
            matchedPresc = { ...pSnap.data(), id: pSnap.id };
          }
        }
        if (!matchedPresc) {
          matchedPresc = await findDocByUidOrEmail('prescribers', userRecord.uid, cleanEmail);
        }

        if (tokenData.userType === 'prescriber' || matchedPresc) {
          const resolvedPrescId = matchedPresc?.id || tokenData.targetId;
          const isAdminFlag = Boolean(matchedPresc?.isAdmin);
          const isMasterFlag = Boolean(isAdminFlag || matchedPresc?.isMaster);
          const mappedRole = mapRoleTypeToSystemRole(matchedPresc?.roleType, isAdminFlag);

          if (matchedPresc) {
            await db.collection('prescribers').doc(matchedPresc.id).set(
              {
                firebaseUid: userRecord.uid,
                passwordChangedAt: nowIso,
                updatedAt: nowIso
              },
              { merge: true }
            );
          }

          await db.collection('users').doc(userRecord.uid).set(
            {
              id: userRecord.uid,
              email: cleanEmail,
              name: matchedPresc?.name || tokenData.targetName || 'Prescritor',
              role: mappedRole,
              ...(resolvedPrescId ? { prescriberId: resolvedPrescId } : {}),
              isAdmin: isAdminFlag,
              isMaster: isMasterFlag,
              status: matchedPresc?.status === 'SYNCED' ? 'Ativo' : matchedPresc?.status || 'Ativo',
              passwordChangedAt: nowIso,
              requiresPasswordChange: false,
              updatedAt: nowIso
            },
            { merge: true }
          );

          if (typeof authService.setCustomUserClaims === 'function') {
            const adminCheckSnap = await db.collection('admins').doc(userRecord.uid).get();
            const preserveAdmin = isAdminFlag || adminCheckSnap.exists;
            await authService.setCustomUserClaims(userRecord.uid, {
              role: preserveAdmin ? 'admin' : mappedRole,
              admin: preserveAdmin,
              isMaster: preserveAdmin || isMasterFlag
            });
          }
        } else {
          const userDocRef = db.collection('users').doc(userRecord.uid);
          const userDocSnap = await userDocRef.get();
          if (userDocSnap.exists) {
            await userDocRef.set(
              {
                passwordChangedAt: nowIso,
                requiresPasswordChange: false,
                updatedAt: nowIso
              },
              { merge: true }
            );
          }
        }
      }

      await recordAuditLog({
        actorUid: userRecord.uid,
        actorEmail: cleanEmail,
        action: 'PASSWORD_RESET_TOKEN_CONSUMED',
        resource: 'user',
        resourceId: userRecord.uid,
        details: `Senha de acesso para ${cleanEmail} redefinida com sucesso utilizando token único.`,
        ip: req.ip
      });

      res.json({
        success: true,
        message: 'Sua senha foi redefinida com sucesso! Você já pode entrar com sua nova senha.'
      });
    } catch (err: any) {
      console.error('Error resetting password with token:', err?.message || err);
      res.status(500).json({
        error: 'RESET_FAILED',
        message: 'Falha ao redefinir senha com o token fornecido.'
      });
    }
  });

  // Preserve unused import check avoidance in strict mode
  void crypto;

  return router;
}
