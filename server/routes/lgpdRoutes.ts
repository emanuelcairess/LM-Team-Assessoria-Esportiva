import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  LGPD_CURRENT_VERSION,
  LGPD_PRIVACY_VERSION,
  LGPD_TERMS_VERSION
} from '../../src/config/lgpd';
import { sanitizeUserEntity } from '../../src/services/userSecurity';
import type { AuthenticatedRequest, FirestoreHelpers } from '../types';
import { formatZodError } from '../validation/schemas';

export interface LgpdRoutesDeps {
  db: any;
  authService: any;
  storage?: any;
  authenticateUser: RequestHandler;
  helpers: FirestoreHelpers;
}

const lgpdConsentSchema = z.object({
  version: z.string().trim().min(1).max(32).default(LGPD_CURRENT_VERSION),
  acceptedTerms: z.literal(true),
  acceptedPrivacy: z.literal(true),
  acceptedHealthData: z.literal(true)
});

const anonymizeUserSchema = z.object({
  targetUid: z.string().trim().min(1, 'UID do titular é obrigatório.'),
  reason: z
    .string()
    .trim()
    .min(5, 'Informe a justificativa legal/administrativa (mínimo 5 caracteres).')
    .max(500),
  deleteAuthAccount: z.boolean().optional().default(true)
});

async function getDefaultBucketSafely(): Promise<any | null> {
  try {
    const { getApps } = await import('firebase-admin/app');
    if (!getApps().length) {
      return null;
    }
    const { getStorage } = await import('firebase-admin/storage');
    return getStorage().bucket();
  } catch {
    return null;
  }
}

async function readSubcollectionSafely(docRef: any, subName: string): Promise<Record<string, unknown>[]> {
  if (!docRef || typeof docRef.collection !== 'function') {
    return [];
  }
  try {
    const subSnap = await docRef.collection(subName).get();
    const items: Record<string, unknown>[] = [];
    if (subSnap && Array.isArray(subSnap.docs)) {
      for (const docSnap of subSnap.docs) {
        const docData = typeof docSnap.data === 'function' ? docSnap.data() : {};
        items.push(sanitizeUserEntity({ ...docData, id: docSnap.id }));
      }
    } else if (subSnap && typeof subSnap.forEach === 'function') {
      subSnap.forEach((docSnap: any) => {
        const docData = typeof docSnap.data === 'function' ? docSnap.data() : {};
        items.push(sanitizeUserEntity({ ...docData, id: docSnap.id }));
      });
    }
    return items;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[LGPD] Notice reading subcollection ${subName}:`, message);
    return [];
  }
}

export function createLgpdRoutes({
  db,
  authService,
  storage,
  authenticateUser,
  helpers
}: LgpdRoutesDeps): Router {
  const router = Router();
  const { recordAuditLog } = helpers;

  router.get('/api/lgpd/consent-status', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    try {
      const userSnap = await db.collection('users').doc(caller.uid).get();
      const userData = userSnap.exists ? userSnap.data() : null;
      const consent = userData?.lgpdConsent || null;
      const accepted = Boolean(
        consent?.version === LGPD_CURRENT_VERSION && consent?.healthDataConsent === true
      );

      return res.status(200).json({
        success: true,
        currentVersion: LGPD_CURRENT_VERSION,
        accepted,
        consent: consent || null
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Error reading /api/lgpd/consent-status:', message);
      return res.status(503).json({
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao consultar status de consentimento LGPD.'
      });
    }
  });

  router.post('/api/lgpd/consent', authenticateUser, async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    const parsed = lgpdConsentSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message:
          formatZodError(parsed.error) ||
          'É necessário aceitar os Termos de Uso, Política de Privacidade e Consentimento de Dados de Saúde.'
      });
    }

    const nowIso = new Date().toISOString();
    const lgpdConsent = {
      version: parsed.data.version,
      termsVersion: LGPD_TERMS_VERSION,
      privacyVersion: LGPD_PRIVACY_VERSION,
      healthDataConsent: true,
      acceptedAt: nowIso
    };

    try {
      await db.collection('users').doc(caller.uid).set(
        {
          lgpdConsent,
          updatedAt: nowIso
        },
        { merge: true }
      );

      await recordAuditLog({
        actorUid: caller.uid,
        actorEmail: caller.email,
        action: 'LGPD_CONSENT_ACCEPTED',
        resource: 'lgpd',
        resourceId: caller.uid,
        details: `Consentimento LGPD (versão ${lgpdConsent.version}) aceito pelo titular ${caller.email || caller.uid}.`,
        changes: { version: lgpdConsent.version },
        ip: req.ip
      });

      return res.status(200).json({
        success: true,
        consent: lgpdConsent
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Error persisting /api/lgpd/consent:', message);
      return res.status(500).json({
        error: 'PERSISTENCE_FAILED',
        message: 'Erro ao registrar consentimento LGPD.'
      });
    }
  });

  const handleDataExport = async (req: AuthenticatedRequest, res: Response) => {
    const caller = req.user!;
    const targetUid = (req.params.subjectUid || caller.uid).trim();

    if (!targetUid) {
      return res.status(400).json({
        error: 'BAD_REQUEST',
        message: 'UID do titular é obrigatório para exportação.'
      });
    }

    if (targetUid !== caller.uid && !caller.isAdmin) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Apenas o próprio titular ou um Administrador Geral pode exportar estes dados.'
      });
    }

    try {
      const userSnap = await db.collection('users').doc(targetUid).get();
      const userData = userSnap.exists ? userSnap.data() : null;
      const user = userData ? sanitizeUserEntity({ ...userData, id: targetUid }) : null;

      const athleteId: string | undefined =
        userData?.athleteId || (targetUid === caller.uid ? caller.athleteId : undefined);

      let athlete: Record<string, unknown> | null = null;
      let prescriptions: Record<string, unknown>[] = [];
      let checkins: Record<string, unknown>[] = [];

      if (athleteId) {
        const athRef = db.collection('athletes').doc(athleteId);
        const athSnap = await athRef.get();
        athlete = athSnap.exists ? sanitizeUserEntity({ ...athSnap.data(), id: athleteId }) : null;
        prescriptions = await readSubcollectionSafely(athRef, 'prescriptions');
        checkins = await readSubcollectionSafely(athRef, 'checkins');
      }

      const prescriberId: string | undefined =
        userData?.prescriberId || (targetUid === caller.uid ? caller.prescriberId : undefined);

      let prescriber: Record<string, unknown> | null = null;
      if (prescriberId) {
        const prescSnap = await db.collection('prescribers').doc(prescriberId).get();
        prescriber = prescSnap.exists ? sanitizeUserEntity({ ...prescSnap.data(), id: prescriberId }) : null;
      }

      await recordAuditLog({
        actorUid: caller.uid,
        actorEmail: caller.email,
        action: 'LGPD_DATA_EXPORTED',
        resource: 'lgpd',
        resourceId: targetUid,
        details: `Portabilidade LGPD executada para o titular ${targetUid} por ${caller.email || caller.uid}.`,
        changes: {
          hasUser: Boolean(user),
          hasAthlete: Boolean(athlete),
          prescriptionsCount: prescriptions.length,
          checkinsCount: checkins.length,
          hasPrescriber: Boolean(prescriber)
        },
        ip: req.ip
      });

      const safeFilenameUid = targetUid.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Disposition', `attachment; filename="lm-team-lgpd-export-${safeFilenameUid}.json"`);

      return res.status(200).json({
        exportedAt: new Date().toISOString(),
        lgpdVersion: LGPD_CURRENT_VERSION,
        subjectUid: targetUid,
        user,
        athlete,
        prescriptions,
        checkins,
        prescriber
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Error exporting LGPD data:', message);
      return res.status(503).json({
        error: 'FIRESTORE_UNAVAILABLE',
        message: 'Falha ao exportar dados pessoais do titular.'
      });
    }
  };

  router.get('/api/lgpd/my-data', authenticateUser, handleDataExport);
  router.get('/api/lgpd/export/:subjectUid', authenticateUser, handleDataExport);

  router.post(
    '/api/admin/lgpd/anonymize-user',
    authenticateUser,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.user!;
      if (!actor.isAdmin) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'Apenas Administradores Gerais podem executar anonimização/exclusão LGPD.'
        });
      }

      const parsed = anonymizeUserSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: formatZodError(parsed.error) || 'Dados inválidos para anonimização LGPD.'
        });
      }

      const { targetUid, reason, deleteAuthAccount } = parsed.data;
      if (targetUid === actor.uid) {
        return res.status(400).json({
          error: 'FORBIDDEN',
          message: 'Não é possível anonimizar o administrador ativo.'
        });
      }

      try {
        const nowIso = new Date().toISOString();
        const userRef = db.collection('users').doc(targetUid);
        const userSnap = await userRef.get();
        const existingUser = userSnap.exists ? userSnap.data() : null;

        const athleteId: string | undefined = existingUser?.athleteId || undefined;
        const prescriberId: string | undefined = existingUser?.prescriberId || undefined;

        let purgedSubcollections = 0;

        if (athleteId) {
          const athRef = db.collection('athletes').doc(athleteId);
          if (typeof athRef.collection === 'function') {
            for (const subName of ['prescriptions', 'checkins']) {
              const subColRef = athRef.collection(subName);
              const subSnap = await subColRef.get();
              const subDocs = Array.isArray(subSnap?.docs) ? subSnap.docs : [];
              for (const docSnap of subDocs) {
                if (docSnap?.ref && typeof docSnap.ref.delete === 'function') {
                  await docSnap.ref.delete();
                } else if (typeof subColRef.doc === 'function') {
                  await subColRef.doc(docSnap.id).delete();
                }
                purgedSubcollections++;
              }
            }
          }

          await athRef.set(
            {
              id: athleteId,
              name: 'Titular Anonimizado (LGPD)',
              email: '',
              phone: '',
              cpf: '',
              birthDate: '',
              avatar: '',
              notes: '',
              measurementsHistory: [],
              status: 'Inativo',
              anonymizedAt: nowIso,
              updatedAt: Date.now()
            },
            { merge: false }
          );
        }

        if (prescriberId) {
          await db.collection('prescribers').doc(prescriberId).set(
            {
              id: prescriberId,
              name: 'Profissional Anonimizado (LGPD)',
              email: '',
              phone: '',
              birthDate: '',
              avatar: '',
              bio: '',
              status: 'Inativo',
              isAdmin: false,
              isMaster: false,
              anonymizedAt: nowIso,
              updatedAt: nowIso
            },
            { merge: false }
          );
        }

        await userRef.set(
          {
            id: targetUid,
            name: 'Titular Anonimizado (LGPD)',
            email: 'anonimizado@lgpd.invalid',
            role: existingUser?.role || 'athlete',
            status: 'Inativo',
            phone: '',
            cpf: '',
            birthDate: '',
            avatar: '',
            bio: '',
            isAdmin: false,
            isMaster: false,
            anonymizedAt: nowIso,
            anonymizationReason: reason,
            updatedAt: nowIso
          },
          { merge: false }
        );

        await db.collection('admins').doc(targetUid).delete();

        let bucket = storage || (await getDefaultBucketSafely());
        if (bucket && typeof bucket.deleteFiles !== 'function' && typeof bucket.bucket === 'function') {
          try {
            bucket = bucket.bucket();
          } catch {
            bucket = null;
          }
        }

        if (bucket && typeof bucket.deleteFiles === 'function') {
          const prefixes = [...(athleteId ? [`athletes/${athleteId}/`] : []), `avatars/${targetUid}/`];
          for (const prefix of prefixes) {
            try {
              await bucket.deleteFiles({ prefix });
            } catch (storageErr: unknown) {
              const msg = storageErr instanceof Error ? storageErr.message : String(storageErr);
              console.warn(`[LGPD] Notice cleaning storage prefix ${prefix}:`, msg);
            }
          }
        }

        let authDeleted = false;
        if (deleteAuthAccount !== false && authService && typeof authService.deleteUser === 'function') {
          try {
            await authService.deleteUser(targetUid);
            authDeleted = true;
          } catch (authErr: any) {
            const code = authErr?.code || authErr?.errorInfo?.code;
            if (code === 'auth/user-not-found') {
              authDeleted = false;
            } else {
              throw authErr;
            }
          }
        }

        await recordAuditLog({
          actorUid: actor.uid,
          actorEmail: actor.email,
          action: 'LGPD_DATA_ANONYMIZED',
          resource: 'lgpd',
          resourceId: targetUid,
          details: `Anonimização/exclusão LGPD concluída para o titular ${targetUid}.`,
          changes: {
            anonymizedAt: nowIso,
            reason,
            athleteAnonymized: Boolean(athleteId),
            prescriberAnonymized: Boolean(prescriberId),
            purgedSubcollections,
            authDeleted
          },
          ip: req.ip
        });

        return res.status(200).json({
          success: true,
          targetUid,
          anonymizedAt: nowIso,
          purgedSubcollections,
          authDeleted
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('Error during LGPD user anonymization:', message);
        return res.status(500).json({
          error: 'LGPD_ANONYMIZATION_FAILED',
          message: 'Falha ao executar anonimização/exclusão LGPD.'
        });
      }
    }
  );

  return router;
}
