import crypto from 'crypto';
import { Router, type Response, type RequestHandler } from 'express';
import { provisionTeam } from '../../scripts/provision-team';
import { sanitizeUserEntity } from '../../src/services/userSecurity';
import { MASTER_ADMIN_EMAIL } from '../lib/firebaseAdmin';
import { extractLocalBrazilianDigits } from '../../src/utils/whatsappInvite';
import {
  getCanonicalAppUrl,
  isLinkedProfessionalForAthlete,
  mapRoleTypeToSystemRole,
  sha256Hex
} from '../lib/helpers';
import type { AuthenticatedRequest, FirestoreHelpers } from '../types';
import {
  createPrescriberSchema,
  deleteRecordSchema,
  formatZodError,
  generateUserResetLinkSchema,
  promoteAdminSchema,
  setAthletePasswordSchema,
  setPrescriberPasswordSchema,
  toggleStatusSchema,
  updateAthleteAssignmentsSchema,
  updatePrescriberSchema
} from '../validation/schemas';

interface AdminRoutesDeps {
  db: any;
  authService: any;
  authenticateUser: RequestHandler;
  helpers: FirestoreHelpers;
}

export function createAdminRoutes({ db, authService, authenticateUser, helpers }: AdminRoutesDeps): Router {
  const router = Router();
  const { findDocByUidOrEmail, recordAuditLog } = helpers;

  router.post('/api/admin/create-prescriber', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin && !actor.isMaster) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas Administradores Gerais ou Prescritores Master têm permissão para cadastrar profissionais.'
      });
    }

    const parsed = createPrescriberSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Nome, e-mail e especialidade profissional são obrigatórios.'
      });
    }

    const {
      name,
      email: cleanEmail,
      roleType,
      phone,
      birthDate,
      crm_crn_cref,
      bio,
      isAdmin: requestedAdmin,
      isMaster: requestedMaster,
      firebaseUid
    } = parsed.data;

    if (requestedAdmin && !actor.isAdmin) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas Administradores Gerais podem conceder privilégios de Administrador.'
      });
    }

    const prescriberId =
      (parsed.data.id && parsed.data.id.trim()) ||
      `coach-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const isNewAdmin = Boolean(actor.isAdmin && requestedAdmin);
    const isNewMaster = Boolean(isNewAdmin || requestedMaster);
    const mappedRole = mapRoleTypeToSystemRole(roleType, isNewAdmin);

    const prescriberDoc: any = {
      id: prescriberId,
      name: name.trim(),
      email: cleanEmail,
      roleType: roleType.trim(),
      phone: phone || '',
      birthDate: birthDate || '',
      crm_crn_cref: crm_crn_cref || '',
      avatar: parsed.data.avatar || '',
      bio: bio || '',
      isAdmin: isNewAdmin,
      isMaster: isNewMaster,
      status: parsed.data.status || 'Ativo',
      firebaseUid: firebaseUid || '',
      createdAt: parsed.data.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: {
        id: actor.uid,
        name: actor.email || 'Admin',
        role: actor.role
      }
    };

    try {
      const rawPassword = parsed.data.password ? parsed.data.password.trim() : undefined;
      let linkedUid = firebaseUid || '';
      let inviteResetLink = '';

      let authUser: any = null;
      try {
        authUser = await authService.getUserByEmail(cleanEmail);
        if (rawPassword) {
          await authService.updateUser(authUser.uid, {
            password: rawPassword,
            displayName: prescriberDoc.name,
            emailVerified: true
          });
        }
      } catch (err: any) {
        if (err?.code === 'auth/user-not-found') {
          authUser = await authService.createUser({
            email: cleanEmail,
            password: rawPassword || `${crypto.randomBytes(12).toString('base64url')}Aa1!`,
            displayName: prescriberDoc.name,
            emailVerified: true
          });
        } else {
          throw err;
        }
      }

      if (authUser?.uid) {
        linkedUid = authUser.uid;
        prescriberDoc.firebaseUid = linkedUid;

        await authService.setCustomUserClaims(linkedUid, {
          role: mappedRole,
          admin: isNewAdmin,
          isMaster: isNewMaster
        });

        try {
          inviteResetLink = await authService.generatePasswordResetLink(cleanEmail);
        } catch (linkErr: any) {
          console.warn('[AUTH] Notice generating invite reset link:', linkErr?.message || linkErr);
        }
      }

      const sanitizedPrescriber = sanitizeUserEntity(prescriberDoc);
      await db.collection('prescribers').doc(prescriberId).set(sanitizedPrescriber, { merge: true });

      if (linkedUid) {
        await db.collection('users').doc(linkedUid).set(
          sanitizeUserEntity({
            id: linkedUid,
            email: cleanEmail,
            name: prescriberDoc.name,
            role: mappedRole,
            prescriberId,
            isAdmin: isNewAdmin,
            isMaster: isNewMaster,
            status: prescriberDoc.status || 'Ativo',
            phone: prescriberDoc.phone,
            avatar: prescriberDoc.avatar,
            updatedAt: new Date().toISOString()
          }),
          { merge: true }
        );

        if (isNewAdmin) {
          await db.collection('admins').doc(linkedUid).set(
            {
              uid: linkedUid,
              email: cleanEmail,
              assignedBy: actor.uid,
              assignedAt: new Date().toISOString()
            },
            { merge: true }
          );
        }
      }

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'CREATE_PRESCRIBER',
        resource: 'prescriber',
        resourceId: prescriberId,
        details: `Profissional ${prescriberDoc.name} (${prescriberDoc.roleType}) cadastrado como role '${mappedRole}'.`,
        changes: sanitizedPrescriber,
        ip: req.ip
      });

      res.json({
        success: true,
        prescriber: sanitizedPrescriber,
        inviteResetLink: inviteResetLink || undefined
      });
    } catch (err: any) {
      console.error('Explicit error creating prescriber:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PERSISTENCE_FAILED',
        message: `Falha ao cadastrar profissional: ${err?.message || 'Erro interno.'}`
      });
    }
  });

  router.post('/api/admin/update-prescriber', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin && !actor.isMaster) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas Administradores Gerais ou Prescritores Master têm permissão para atualizar profissionais.'
      });
    }

    const parsed = updatePrescriberSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'ID do prescritor é obrigatório para atualização.'
      });
    }

    const prescriberId = (parsed.data.id || parsed.data.prescriberId || '').trim();

    try {
      const snap = await db.collection('prescribers').doc(prescriberId).get();
      if (!snap.exists) {
        return res.status(404).json({
          error: 'NOT_FOUND',
          message: 'Prescritor não encontrado.'
        });
      }
      const existingData = snap.data() || {};

      if (!actor.isAdmin && existingData.isAdmin) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Prescritores Master não possuem permissão para alterar dados de um Administrador Geral.'
        });
      }

      if (!actor.isAdmin && parsed.data.isAdmin) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores Gerais podem conceder privilégios de Administrador.'
        });
      }

      const cleanEmail = (parsed.data.email || existingData.email || '').toLowerCase().trim();
      const nextIsAdmin = actor.isAdmin ? Boolean(parsed.data.isAdmin ?? existingData.isAdmin) : Boolean(existingData.isAdmin);
      const nextIsMaster = Boolean(nextIsAdmin || (parsed.data.isMaster ?? existingData.isMaster));
      const nextRoleType = parsed.data.roleType || existingData.roleType;
      const mappedRole = mapRoleTypeToSystemRole(nextRoleType, nextIsAdmin);

      const updatedFields: any = {
        ...existingData,
        ...parsed.data,
        id: prescriberId,
        email: cleanEmail,
        roleType: nextRoleType,
        isAdmin: nextIsAdmin,
        isMaster: nextIsMaster,
        updatedAt: new Date().toISOString()
      };

      const sanitized = sanitizeUserEntity(updatedFields);
      await db.collection('prescribers').doc(prescriberId).set(sanitized, { merge: true });

      const linkedUid = updatedFields.firebaseUid || existingData.firebaseUid;
      if (linkedUid) {
        await db.collection('users').doc(linkedUid).set(
          sanitizeUserEntity({
            name: updatedFields.name,
            email: cleanEmail,
            phone: updatedFields.phone,
            avatar: updatedFields.avatar,
            role: mappedRole,
            isAdmin: nextIsAdmin,
            isMaster: nextIsMaster,
            status: updatedFields.status,
            updatedAt: new Date().toISOString()
          }),
          { merge: true }
        );

        try {
          await authService.setCustomUserClaims(linkedUid, {
            role: mappedRole,
            admin: nextIsAdmin,
            isMaster: nextIsMaster
          });
        } catch (claimErr: any) {
          console.warn('[AUTH] Notice syncing custom claims in update-prescriber:', claimErr?.message || claimErr);
        }
      }

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'UPDATE_PRESCRIBER',
        resource: 'prescriber',
        resourceId: prescriberId,
        details: `Dados do profissional ${updatedFields.name || prescriberId} atualizados (role '${mappedRole}').`,
        changes: sanitized,
        ip: req.ip
      });

      res.json({
        success: true,
        message: 'Prescritor atualizado com sucesso.',
        prescriber: sanitized
      });
    } catch (err: any) {
      console.error('Explicit error updating prescriber:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PERSISTENCE_FAILED',
        message: `Falha ao atualizar profissional no Firestore: ${err?.message || 'Erro de gravação.'}`
      });
    }
  });

  router.post('/api/admin/promote-admin', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas o Administrador Geral pode conceder permissões administrativas.'
      });
    }

    const parsed = promoteAdminSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'ID do prescritor ou UID do usuário é obrigatório.'
      });
    }
    const { prescriberId, targetUid } = parsed.data;

    try {
      const nowIso = new Date().toISOString();
      let resolvedUid = targetUid || '';

      if (prescriberId) {
        const prescSnap = await db.collection('prescribers').doc(prescriberId).get();
        if (prescSnap.exists && !resolvedUid) {
          resolvedUid = prescSnap.data()?.firebaseUid || '';
        }
        await db.collection('prescribers').doc(prescriberId).set(
          { isAdmin: true, isMaster: true, updatedAt: nowIso },
          { merge: true }
        );
      }

      if (resolvedUid) {
        await db.collection('users').doc(resolvedUid).set(
          { role: 'admin', isAdmin: true, isMaster: true, updatedAt: nowIso },
          { merge: true }
        );

        await db.collection('admins').doc(resolvedUid).set(
          { uid: resolvedUid, assignedBy: actor.uid, assignedAt: nowIso },
          { merge: true }
        );

        await authService.setCustomUserClaims(resolvedUid, { admin: true, isMaster: true, role: 'admin' });
      }

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'PROMOTE_ADMIN',
        resource: 'user',
        resourceId: resolvedUid || prescriberId || '',
        details: `Privilégio de Administrador Geral concedido para ${resolvedUid || prescriberId}.`,
        changes: { isAdmin: { before: false, after: true }, role: { after: 'admin' } },
        ip: req.ip
      });

      res.json({ success: true, message: 'Usuário promovido a Administrador Geral com sucesso.' });
    } catch (err: any) {
      console.error('Explicit error promoting admin:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PERSISTENCE_FAILED',
        message: `Falha ao promover usuário a Administrador Geral: ${err?.message || 'Erro de gravação.'}`
      });
    }
  });

  router.post(
    '/api/admin/update-athlete-assignments',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin && actor.role !== 'coach') {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores ou Treinadores podem alterar vínculos de atletas.'
        });
      }

      const parsed = updateAthleteAssignmentsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: formatZodError(parsed.error) || 'athleteId é obrigatório.'
        });
      }

      const { athleteId, coachId, coachName, nutritionistId, nutritionistName, doctorId, doctorName, assignedPrescriberIds } =
        parsed.data;

      try {
        const existingSnap = await db.collection('athletes').doc(athleteId).get();
        const beforeData = existingSnap.exists ? existingSnap.data() : {};

        if (!actor.isAdmin && !isLinkedProfessionalForAthlete(actor, beforeData, athleteId)) {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Treinadores só podem gerenciar vínculos de atletas atribuídos a eles.'
          });
        }

        const assignmentUpdates: any = { updatedAt: Date.now() };
        if (coachId !== undefined) assignmentUpdates.coachId = coachId;
        if (coachName !== undefined) assignmentUpdates.coachName = coachName;
        if (nutritionistId !== undefined) assignmentUpdates.nutritionistId = nutritionistId;
        if (nutritionistName !== undefined) assignmentUpdates.nutritionistName = nutritionistName;
        if (doctorId !== undefined) assignmentUpdates.doctorId = doctorId;
        if (doctorName !== undefined) assignmentUpdates.doctorName = doctorName;
        if (assignedPrescriberIds !== undefined) assignmentUpdates.assignedPrescriberIds = assignedPrescriberIds;

        await db.collection('athletes').doc(athleteId).set(assignmentUpdates, { merge: true });

        const targetProfessionals = Array.from(
          new Set(
            [coachId, nutritionistId, doctorId, ...(Array.isArray(assignedPrescriberIds) ? assignedPrescriberIds : [])].filter(
              (id): id is string => Boolean(id)
            )
          )
        );
        for (const profUid of targetProfessionals) {
          const profSnap = await db.collection('users').doc(profUid).get();
          if (profSnap.exists) {
            const currentList: string[] = Array.isArray(profSnap.data()?.assignedAthleteIds)
              ? profSnap.data().assignedAthleteIds
              : [];
            if (!currentList.includes(athleteId)) {
              await db.collection('users').doc(profUid).set(
                {
                  assignedAthleteIds: [...currentList, athleteId],
                  updatedAt: new Date().toISOString()
                },
                { merge: true }
              );
            }
          }
        }

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'UPDATE_ATHLETE_ASSIGNMENTS',
          resource: 'athlete',
          resourceId: athleteId,
          details: `Vínculos profissionais do atleta ${beforeData?.name || athleteId} atualizados.`,
          changes: {
            before: { coach: beforeData?.coachName, nutri: beforeData?.nutritionistName, doctor: beforeData?.doctorName },
            after: { coach: coachName, nutri: nutritionistName, doctor: doctorName }
          },
          ip: req.ip
        });

        res.json({ success: true, message: 'Vínculos de profissionais atualizados com sucesso.' });
      } catch (err: any) {
        console.error('Explicit error updating assignments:', err?.message || err);
        res.status(500).json({
          success: false,
          error: 'PERSISTENCE_FAILED',
          message: `Falha ao atualizar vínculos do atleta no Firestore: ${err?.message || 'Erro de gravação.'}`
        });
      }
    }
  );

  router.post('/api/admin/delete-record', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas Administradores Gerais podem excluir cadastros do sistema.'
      });
    }

    const parsed = deleteRecordSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Tipo de recurso e ID são obrigatórios.'
      });
    }
    const { resource, resourceId } = parsed.data;

    const collectionMap: Record<'prescriber' | 'athlete' | 'user', 'prescribers' | 'athletes' | 'users'> = {
      prescriber: 'prescribers',
      athlete: 'athletes',
      user: 'users'
    };
    const targetCollection = collectionMap[resource];

    if (resource === 'user' && resourceId === actor.uid) {
      return res.status(400).json({ error: 'FORBIDDEN', message: 'Não é possível excluir o usuário administrador ativo.' });
    }

    try {
      const snap = await db.collection(targetCollection).doc(resourceId).get();
      const existingData = snap.exists ? sanitizeUserEntity(snap.data()) : null;

      await db.collection(targetCollection).doc(resourceId).delete();

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'DELETE_RECORD',
        resource,
        resourceId,
        details: `Cadastro (${resource}) ${existingData?.name || resourceId} excluído permanentemente.`,
        changes: { deletedRecord: existingData },
        ip: req.ip
      });

      res.json({ success: true, message: `Registro ${resourceId} excluído com sucesso.` });
    } catch (err: any) {
      console.error('Explicit error deleting record:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PERSISTENCE_FAILED',
        message: `Falha ao excluir registro do Firestore: ${err?.message || 'Erro de exclusão.'}`
      });
    }
  });

  router.post('/api/admin/toggle-status', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin && !actor.isMaster) {
      return res.status(403).json({ error: 'FORBIDDEN', message: 'Permissão negada.' });
    }

    const parsed = toggleStatusSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: formatZodError(parsed.error) || 'Dados incompletos ou status inválido.'
      });
    }
    const { resource, resourceId, nextStatus } = parsed.data;

    try {
      const collectionName: 'athletes' | 'prescribers' = resource === 'athlete' ? 'athletes' : 'prescribers';
      const existingSnap = await db.collection(collectionName).doc(resourceId).get();
      if (collectionName === 'prescribers' && existingSnap.exists && existingSnap.data()?.isAdmin && !actor.isAdmin) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Prescritores Master não podem alterar o status de um Administrador Geral.'
        });
      }

      await db.collection(collectionName).doc(resourceId).set(
        { status: nextStatus, updatedAt: Date.now() },
        { merge: true }
      );

      const linkedUid = existingSnap.exists ? existingSnap.data()?.firebaseUid : null;
      if (linkedUid) {
        await db.collection('users').doc(linkedUid).set(
          { status: nextStatus, updatedAt: new Date().toISOString() },
          { merge: true }
        );
      }

      await recordAuditLog({
        actorUid: actor.uid,
        actorEmail: actor.email,
        action: 'TOGGLE_STATUS',
        resource,
        resourceId,
        details: `Status de ${resource} alterado para ${nextStatus}.`,
        changes: { status: nextStatus },
        ip: req.ip
      });

      res.json({ success: true, status: nextStatus });
    } catch (err: any) {
      console.error('Explicit error toggling status:', err?.message || err);
      res.status(500).json({
        success: false,
        error: 'PERSISTENCE_FAILED',
        message: `Falha ao atualizar status no Firestore: ${err?.message || 'Erro de gravação.'}`
      });
    }
  });

  router.get('/api/admin/audit-logs', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const actor = req.user!;
    if (!actor.isAdmin) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas Administradores Gerais podem visualizar a trilha de auditoria.'
      });
    }

    try {
      const snap = await db.collection('audit_logs').orderBy('timestamp', 'desc').limit(50).get();
      const logs: any[] = [];
      snap.forEach((docSnap: any) => logs.push({ ...docSnap.data(), id: docSnap.id }));
      res.json({ success: true, logs });
    } catch (err: any) {
      console.error('Explicit error fetching audit logs:', err?.message || err);
      res.status(503).json({
        success: false,
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar trilha de auditoria.'
      });
    }
  });

  router.post(
    '/api/admin/migrate-users-to-auth',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin) {
        return res.status(403).json({ error: 'FORBIDDEN', message: 'Apenas Administradores podem executar a migração.' });
      }

      try {
        let migratedAthletes = 0;
        let migratedPrescribers = 0;
        let purgedFieldsCount = 0;
        const resetLinks: Array<{ email: string; resetLink?: string; role: string; name: string }> = [];

        const prescSnap = await db.collection('prescribers').get();
        for (const docSnap of prescSnap.docs) {
          const prescriber: any = { ...docSnap.data(), id: docSnap.id };
          const pEmail = (prescriber.email || '').toLowerCase().trim();
          if (pEmail && pEmail.includes('@')) {
            let userRecord: any = null;
            try {
              userRecord = await authService.getUserByEmail(pEmail);
            } catch (e: any) {
              if (e?.code === 'auth/user-not-found') {
                userRecord = await authService.createUser({
                  email: pEmail,
                  emailVerified: true,
                  displayName: prescriber.name
                });
                migratedPrescribers++;
              }
            }
            if (userRecord?.uid) {
              prescriber.firebaseUid = userRecord.uid;
              const mappedRole = mapRoleTypeToSystemRole(prescriber.roleType, Boolean(prescriber.isAdmin));
              await authService.setCustomUserClaims(userRecord.uid, {
                role: mappedRole,
                admin: Boolean(prescriber.isAdmin),
                isMaster: Boolean(prescriber.isMaster)
              });
              try {
                const link = await authService.generatePasswordResetLink(pEmail);
                resetLinks.push({
                  email: pEmail,
                  resetLink: link,
                  role: prescriber.roleType || 'Prescritor',
                  name: prescriber.name
                });
              } catch {}
            }
          }

          if (prescriber.password || prescriber.accessPassword) {
            purgedFieldsCount++;
          }
          await db.collection('prescribers').doc(prescriber.id).set({
            ...sanitizeUserEntity(prescriber),
            authMigrated: true,
            updatedAt: new Date().toISOString()
          });
        }

        const athSnap = await db.collection('athletes').get();
        for (const docSnap of athSnap.docs) {
          const athlete: any = { ...docSnap.data(), id: docSnap.id };
          const cleanPhone = (athlete.phone || '').replace(/\D/g, '');
          const aEmail = (athlete.email || (cleanPhone ? `${cleanPhone}@athlete.lmteam.com` : '')).toLowerCase().trim();
          if (aEmail && aEmail.includes('@')) {
            let userRecord: any = null;
            try {
              userRecord = await authService.getUserByEmail(aEmail);
            } catch (e: any) {
              if (e?.code === 'auth/user-not-found') {
                userRecord = await authService.createUser({
                  email: aEmail,
                  emailVerified: true,
                  displayName: athlete.name
                });
                migratedAthletes++;
              }
            }
            if (userRecord?.uid) {
              athlete.firebaseUid = userRecord.uid;
              try {
                const link = await authService.generatePasswordResetLink(aEmail);
                resetLinks.push({ email: aEmail, resetLink: link, role: 'athlete', name: athlete.name });
              } catch {}
            }
          }

          if (athlete.password || athlete.accessPassword) {
            purgedFieldsCount++;
          }
          await db.collection('athletes').doc(athlete.id).set({
            ...sanitizeUserEntity(athlete),
            authMigrated: true,
            updatedAt: Date.now()
          });
        }

        const usersSnap = await db.collection('users').get();
        for (const docSnap of usersSnap.docs) {
          const u: any = { ...docSnap.data(), id: docSnap.id };
          if (u.password || u.accessPassword) {
            purgedFieldsCount++;
            await db.collection('users').doc(u.id).set(sanitizeUserEntity(u));
          }
        }

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'MIGRATE_USERS_TO_FIREBASE_AUTH',
          resource: 'user',
          resourceId: 'all',
          details: `Migração unificada concluída. Atletas: ${migratedAthletes}, Prescritores: ${migratedPrescribers}, Senhas purgadas: ${purgedFieldsCount}.`,
          changes: { migratedAthletes, migratedPrescribers, purgedFieldsCount },
          ip: req.ip
        });

        res.json({
          success: true,
          message: 'Migração para Firebase Auth concluída e campos de senha purgados com sucesso.',
          migratedAthletes,
          migratedPrescribers,
          purgedFieldsCount,
          resetLinks
        });
      } catch (err: any) {
        console.error('Error during migration:', err?.message || err);
        res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Erro durante processo de migração.' });
      }
    }
  );

  router.post(
    '/api/admin/set-athlete-password',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin && !['coach', 'nutritionist', 'doctor'].includes(actor.role)) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores ou profissionais vinculados podem redefinir senhas de atletas.'
        });
      }

      const parsed = setAthletePasswordSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: formatZodError(parsed.error) || 'Dados inválidos para definição de senha do aluno.'
        });
      }
      const { athleteId, newPassword } = parsed.data;

      const passwordToSet = newPassword || crypto.randomBytes(6).toString('base64url');

      try {
        const snap = await db.collection('athletes').doc(athleteId).get();
        if (!snap.exists) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Aluno não encontrado.' });
        }
        const athleteData = snap.data() || {};

        if (!isLinkedProfessionalForAthlete(actor, athleteData, athleteId)) {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Você não possui vínculo autorizado com este aluno para alterar a senha dele.'
          });
        }

        const cleanPhone = (athleteData.phone || '').replace(/\D/g, '');
        const aEmail = (cleanPhone ? `${cleanPhone}@athlete.lmteam.com` : athleteData.email || '').toLowerCase().trim();

        if (!aEmail || !aEmail.includes('@')) {
          return res.status(400).json({
            error: 'MISSING_IDENTIFIER',
            message: 'O aluno precisa ter telefone ou e-mail cadastrado para criar credencial no Firebase Auth.'
          });
        }

        let targetUid = athleteData.firebaseUid || '';
        try {
          const userRec = await authService.getUserByEmail(aEmail);
          targetUid = userRec.uid;
          await authService.updateUser(userRec.uid, { password: passwordToSet });
        } catch (e: any) {
          if (e?.code === 'auth/user-not-found') {
            const newUser = await authService.createUser({
              email: aEmail,
              password: passwordToSet,
              displayName: athleteData.name
            });
            targetUid = newUser.uid;
          } else {
            throw e;
          }
        }

        const nowIso = new Date().toISOString();
        await db.collection('athletes').doc(athleteId).set(
          {
            firebaseUid: targetUid,
            passwordChangedAt: nowIso,
            updatedAt: Date.now()
          },
          { merge: true }
        );

        if (targetUid) {
          await db.collection('users').doc(targetUid).set(
            {
              id: targetUid,
              email: aEmail,
              name: athleteData.name || 'Atleta',
              role: 'athlete',
              athleteId,
              status: athleteData.status || 'Ativo',
              passwordChangedAt: nowIso,
              updatedAt: nowIso
            },
            { merge: true }
          );
        }

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'UPDATE_ATHLETE_PASSWORD',
          resource: 'athlete',
          resourceId: athleteId,
          details: `Senha de acesso do aluno ${athleteData.name || athleteId} atualizada no Firebase Auth.`,
          changes: { passwordUpdatedInAuth: true },
          ip: req.ip
        });

        res.json({
          success: true,
          message: 'Senha do aluno atualizada no Firebase Auth com sucesso.'
        });
      } catch (err: any) {
        console.error('Explicit error updating athlete password in Auth:', err?.message || err);
        res.status(500).json({
          success: false,
          error: 'AUTH_UPDATE_FAILED',
          message: `Falha ao atualizar senha do aluno no Firebase Auth: ${err?.message || 'Erro de autenticação.'}`
        });
      }
    }
  );

  router.post(
    '/api/admin/set-prescriber-password',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin && !actor.isMaster) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores Gerais ou Prescritores Master têm permissão para alterar senhas de profissionais.'
        });
      }

      const parsed = setPrescriberPasswordSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: formatZodError(parsed.error) || 'Dados inválidos para definição de senha do prescritor.'
        });
      }
      const { prescriberId, newPassword: passwordToSet } = parsed.data;

      try {
        const snap = await db.collection('prescribers').doc(prescriberId).get();
        if (!snap.exists) {
          return res.status(404).json({
            error: 'NOT_FOUND',
            message: 'Prescritor não encontrado no banco de dados.'
          });
        }

        const prescriberData = snap.data() || {};
        if (!actor.isAdmin && prescriberData.isAdmin) {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'Prescritores Master não podem alterar a senha de um Administrador Geral.'
          });
        }

        const targetEmail = (prescriberData.email || '').toLowerCase().trim();
        if (!targetEmail || !targetEmail.includes('@')) {
          return res.status(400).json({
            error: 'MISSING_EMAIL',
            message: 'O prescritor não possui e-mail válido cadastrado.'
          });
        }

        let targetUid = prescriberData.firebaseUid || '';
        try {
          const userRec = await authService.getUserByEmail(targetEmail);
          targetUid = userRec.uid;
          await authService.updateUser(userRec.uid, { password: passwordToSet });
        } catch (getUserErr: any) {
          if (getUserErr?.code === 'auth/user-not-found') {
            const created = await authService.createUser({
              email: targetEmail,
              password: passwordToSet,
              displayName: prescriberData.name,
              emailVerified: true
            });
            targetUid = created.uid;
          } else {
            throw getUserErr;
          }
        }

        const mappedRole = mapRoleTypeToSystemRole(prescriberData.roleType, Boolean(prescriberData.isAdmin));
        await authService.setCustomUserClaims(targetUid, {
          role: mappedRole,
          admin: Boolean(prescriberData.isAdmin),
          isMaster: Boolean(prescriberData.isMaster)
        });

        const nowIso = new Date().toISOString();
        await db.collection('prescribers').doc(prescriberId).set(
          {
            firebaseUid: targetUid,
            passwordChangedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        await db.collection('users').doc(targetUid).set(
          {
            id: targetUid,
            email: targetEmail,
            name: prescriberData.name,
            role: mappedRole,
            isAdmin: Boolean(prescriberData.isAdmin),
            isMaster: Boolean(prescriberData.isMaster),
            status: prescriberData.status || 'Ativo',
            prescriberId,
            passwordChangedAt: nowIso,
            updatedAt: nowIso
          },
          { merge: true }
        );

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'UPDATE_PRESCRIBER_PASSWORD',
          resource: 'prescriber',
          resourceId: prescriberId,
          details: `Senha de acesso do prescritor ${prescriberData.name || prescriberId} atualizada no Firebase Auth.`,
          changes: { passwordUpdatedInAuth: true },
          ip: req.ip
        });

        res.json({
          success: true,
          message: `Senha de ${prescriberData.name || 'prescritor'} atualizada com sucesso!`
        });
      } catch (err: any) {
        console.error('Explicit error setting prescriber password in Auth:', err?.message || err);
        res.status(500).json({
          success: false,
          error: 'AUTH_UPDATE_FAILED',
          message: `Falha ao atualizar senha do prescritor: ${err?.message || 'Erro de autenticação.'}`
        });
      }
    }
  );

  // Authenticated Admin / Linked Professional: Generate Persisted Reset Link (SHA-256 hashed in Firestore)
  router.post(
    '/api/admin/generate-user-reset-link',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin && !['coach', 'nutritionist', 'doctor'].includes(actor.role)) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores ou profissionais autorizados podem gerar links de redefinição.'
        });
      }

      const parsed = generateUserResetLinkSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'INVALID_EMAIL',
          message: formatZodError(parsed.error) || 'E-mail ou telefone com DDD do usuário é obrigatório.'
        });
      }

      const { email, phone, userType, targetId, targetName } = parsed.data;
      const cleanInputEmail = (email || '').trim().toLowerCase();
      const isValidEmail = (val: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);

      try {
        let resolvedUserType: 'athlete' | 'prescriber' | undefined = userType;
        let resolvedTargetId: string | null = targetId || null;
        let resolvedTargetName: string | null = targetName || null;
        let localDigits = extractLocalBrazilianDigits(phone);
        let targetEmail = '';

        const isAthleteIntent = userType === 'athlete' || (!userType && Boolean(phone) && !cleanInputEmail);

        if (isAthleteIntent) {
          resolvedUserType = 'athlete';
          let matchedAth: Record<string, any> | null = null;

          if (targetId) {
            const athSnap = await db.collection('athletes').doc(targetId).get();
            if (athSnap.exists) {
              matchedAth = { ...athSnap.data(), id: athSnap.id };
            }
          }

          if (!targetId && !matchedAth && cleanInputEmail) {
            matchedAth = await findDocByUidOrEmail('athletes', '', cleanInputEmail);
          }

          if (!targetId && !matchedAth && localDigits.length >= 10) {
            const allAthSnap = await db.collection('athletes').get();
            allAthSnap?.forEach((docSnap: any) => {
              if (matchedAth) return;
              const d = docSnap.data() || {};
              if (extractLocalBrazilianDigits(d.phone) === localDigits) {
                matchedAth = { ...d, id: docSnap.id };
              }
            });
          }

          if (matchedAth) {
            resolvedTargetId = matchedAth.id || resolvedTargetId;
            resolvedTargetName = matchedAth.name || resolvedTargetName;
          }

          if (!actor.isAdmin) {
            if (matchedAth) {
              if (!isLinkedProfessionalForAthlete(actor, matchedAth, matchedAth.id)) {
                return res.status(403).json({
                  error: 'FORBIDDEN',
                  message: 'Você só pode gerar links de redefinição para alunos vinculados a você.'
                });
              }
            } else if (!actor.isMaster && actor.role !== 'coach') {
              return res.status(403).json({
                error: 'FORBIDDEN',
                message: 'Apenas Administradores, Masters ou Treinadores podem gerar convite de primeiro acesso.'
              });
            }
          }

          if (localDigits.length < 10 && matchedAth?.phone) {
            localDigits = extractLocalBrazilianDigits(matchedAth.phone);
          }

          if (localDigits.length >= 10) {
            targetEmail = `${localDigits}@athlete.lmteam.com`;
          } else {
            const fallbackEmail = cleanInputEmail || (matchedAth?.email || '').trim().toLowerCase();
            if (!isValidEmail(fallbackEmail)) {
              return res.status(400).json({
                error: 'INVALID_EMAIL',
                message: 'Informe um Telefone / WhatsApp com DDD válido (ou e-mail) para o aluno.'
              });
            }

            // Protege contra colisão com contas administrativas no Firebase Auth
            const adminCol = db.collection('admins');
            const adminSnap =
              typeof adminCol?.where === 'function'
                ? await adminCol.where('email', '==', fallbackEmail).limit(1).get()
                : null;
            if ((adminSnap && !adminSnap.empty) || fallbackEmail === MASTER_ADMIN_EMAIL.toLowerCase()) {
              return res.status(400).json({
                error: 'INVALID_EMAIL',
                message:
                  'Este e-mail pertence a uma conta administrativa. Informe o Telefone / WhatsApp com DDD do aluno para gerar o convite.'
              });
            }
            targetEmail = fallbackEmail;
          }
        } else if (userType === 'prescriber') {
          resolvedUserType = 'prescriber';
          if (!isValidEmail(cleanInputEmail)) {
            return res.status(400).json({
              error: 'INVALID_EMAIL',
              message: 'E-mail válido do prescritor é obrigatório para gerar o convite.'
            });
          }

          if (!actor.isAdmin && !actor.isMaster) {
            return res.status(403).json({
              error: 'FORBIDDEN',
              message: 'Apenas Administradores Gerais ou Prescritores Master podem gerar links para prescritores.'
            });
          }

          let matchedPresc: Record<string, any> | null = null;
          if (targetId) {
            const pSnap = await db.collection('prescribers').doc(targetId).get();
            if (pSnap.exists) {
              matchedPresc = { ...pSnap.data(), id: pSnap.id };
            }
          }
          if (!matchedPresc) {
            matchedPresc = await findDocByUidOrEmail('prescribers', '', cleanInputEmail);
          }

          if (matchedPresc) {
            resolvedTargetId = matchedPresc.id || resolvedTargetId;
            resolvedTargetName = matchedPresc.name || resolvedTargetName;
            if (localDigits.length < 10 && matchedPresc.phone) {
              localDigits = extractLocalBrazilianDigits(matchedPresc.phone);
            }
            if (matchedPresc.isAdmin && !actor.isAdmin) {
              return res.status(403).json({
                error: 'FORBIDDEN',
                message: 'Prescritores Master não podem gerar link de redefinição para um Administrador Geral.'
              });
            }
          }

          targetEmail = cleanInputEmail;
        } else {
          if (!isValidEmail(cleanInputEmail)) {
            return res.status(400).json({
              error: 'INVALID_EMAIL',
              message: 'E-mail do usuário é obrigatório.'
            });
          }

          let matchedAth = await findDocByUidOrEmail('athletes', '', cleanInputEmail);
          const phoneMatch = cleanInputEmail.match(/^(\d{10,11})@athlete\.lmteam\.com$/i);
          if (!matchedAth && phoneMatch) {
            const allAthSnap = await db.collection('athletes').get();
            allAthSnap?.forEach((docSnap: any) => {
              if (matchedAth) return;
              const d = docSnap.data() || {};
              if (extractLocalBrazilianDigits(d.phone) === phoneMatch[1]) {
                matchedAth = { ...d, id: docSnap.id };
              }
            });
          }

          if (!actor.isAdmin) {
            if (!matchedAth || !isLinkedProfessionalForAthlete(actor, matchedAth, matchedAth.id)) {
              return res.status(403).json({
                error: 'FORBIDDEN',
                message: 'Você só pode gerar links de redefinição para alunos vinculados a você.'
              });
            }
          }

          if (matchedAth) {
            resolvedUserType = 'athlete';
            resolvedTargetId = matchedAth.id || resolvedTargetId;
            resolvedTargetName = matchedAth.name || resolvedTargetName;
          }
          targetEmail = cleanInputEmail;
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = sha256Hex(resetToken);
        const expiresAt = Date.now() + 24 * 60 * 60 * 1000;

        await db.collection('password_reset_tokens').doc(tokenHash).set({
          tokenHash,
          email: targetEmail,
          userType: resolvedUserType || null,
          targetId: resolvedTargetId || null,
          targetName: resolvedTargetName || null,
          phone: localDigits || null,
          expiresAt,
          consumed: false,
          createdAt: new Date().toISOString(),
          createdBy: actor.uid
        });

        const appUrl = getCanonicalAppUrl();
        const directResetLink = `${appUrl}/?action=resetPassword&token=${resetToken}&email=${encodeURIComponent(targetEmail)}`;

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'ADMIN_GENERATED_RESET_LINK',
          resource: resolvedUserType || 'user',
          resourceId: resolvedTargetId || targetEmail,
          details: `Link seguro de redefinição/convite gerado para ${resolvedTargetName || targetEmail} (hash armazenado no Firestore).`,
          changes: { generatedBy: actor.uid, targetEmail, userType: resolvedUserType, expiresAt },
          ip: req.ip
        });

        res.json({
          success: true,
          message: `Link oficial gerado com sucesso para ${resolvedTargetName || targetEmail}.`,
          resetLink: directResetLink,
          authEmail: targetEmail,
          expiresIn: '24 horas'
        });
      } catch (err: any) {
        console.error('Error generating reset link:', err?.message || err);
        res.status(500).json({
          success: false,
          error: 'GENERATE_LINK_FAILED',
          message: 'Falha ao gerar link de redefinição para o usuário.'
        });
      }
    }
  );

  // Explicit, Idempotent Administrative Team Provisioning Endpoint
  router.post(
    '/api/admin/maintenance/provision-team',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores Gerais podem executar o provisionamento da equipe.'
        });
      }

      try {
        const result = await provisionTeam({ targetAdminEmail: actor.email || MASTER_ADMIN_EMAIL });
        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'MAINTENANCE_PROVISION_TEAM',
          resource: 'system',
          resourceId: 'provisioning',
          details: result.message,
          changes: { claimsAssigned: result.claimsAssigned, documentsSynced: result.documentsSynced },
          ip: req.ip
        });
        res.json({ success: true, result });
      } catch (err: any) {
        console.error('Explicit error in maintenance provisioning:', err?.message || err);
        res.status(500).json({
          success: false,
          error: 'PROVISIONING_FAILED',
          message: `Falha no provisionamento administrativo: ${err?.message || err}`
        });
      }
    }
  );

  return router;
}
