import crypto from 'crypto';
import { IS_PROD } from './firebaseAdmin';
import type { AuditLogInput, AuthenticatedUser, FirestoreHelpers, SystemRole } from '../types';

/**
 * Maps human-readable clinical specialty (`roleType`) to the authoritative RBAC role
 * enforced by Firestore Security Rules (`coach` | `nutritionist` | `doctor` | `admin`).
 */
export function mapRoleTypeToSystemRole(roleType?: string, isAdmin?: boolean): SystemRole {
  if (isAdmin) return 'admin';
  const normalized = (roleType || '').toLowerCase().trim();
  if (normalized.includes('administrador') || normalized === 'admin') return 'admin';
  if (normalized.includes('nutri')) return 'nutritionist';
  if (normalized.includes('médic') || normalized.includes('medic') || normalized.includes('endocrin')) {
    return 'doctor';
  }
  return 'coach';
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function getCanonicalAppUrl(): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  if (IS_PROD) {
    throw new Error('APP_URL environment variable must be configured with an https:// URL in production.');
  }
  const port = Number(process.env.PORT) || 3000;
  return `http://localhost:${port}`;
}

export function getAllowedCorsOrigins(): string[] {
  const raw = (process.env.ALLOWED_ORIGINS || process.env.APP_URL || '').trim();
  const origins = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (!IS_PROD) {
    origins.push('http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173');
  }
  return Array.from(new Set(origins));
}

export function isLinkedProfessionalForAthlete(
  actor: AuthenticatedUser,
  athleteData: Record<string, any>,
  athleteId: string
): boolean {
  if (actor.isAdmin) return true;
  if (!['coach', 'nutritionist', 'doctor'].includes(actor.role)) return false;

  if (Array.isArray(actor.assignedAthleteIds) && actor.assignedAthleteIds.includes(athleteId)) {
    return true;
  }
  if (
    athleteData?.coachId === actor.uid ||
    athleteData?.nutritionistId === actor.uid ||
    athleteData?.doctorId === actor.uid ||
    (Array.isArray(athleteData?.assignedPrescriberIds) && athleteData.assignedPrescriberIds.includes(actor.uid))
  ) {
    return true;
  }
  return false;
}

export function projectPublicPrescriber(p: Record<string, any>) {
  return {
    id: p.id,
    name: p.name,
    roleType: p.roleType,
    crm_crn_cref: p.crm_crn_cref || '',
    bio: p.bio || '',
    avatar: p.avatar || '',
    status: p.status || 'Ativo'
  };
}

export function createFirestoreHelpers(db: any): FirestoreHelpers {
  async function findDocByUidOrEmail(
    collectionName: 'prescribers' | 'athletes',
    uid: string,
    email?: string
  ): Promise<Record<string, any> | null> {
    const colRef = db.collection(collectionName);

    const byUidSnap = await colRef.where('firebaseUid', '==', uid).limit(1).get();
    if (byUidSnap && !byUidSnap.empty) {
      const first = byUidSnap.docs[0];
      return { ...first.data(), id: first.id };
    }

    if (email) {
      const cleanEmail = email.toLowerCase().trim();
      const byEmailSnap = await colRef.where('email', '==', cleanEmail).limit(1).get();
      if (byEmailSnap && !byEmailSnap.empty) {
        const first = byEmailSnap.docs[0];
        return { ...first.data(), id: first.id };
      }
    }

    return null;
  }

  async function recordAuditLog(log: AuditLogInput) {
    const logId = `audit_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const fullLog = {
      id: logId,
      actorUid: log.actorUid,
      actorEmail: log.actorEmail || 'unknown',
      action: log.action,
      resource: log.resource,
      resourceId: log.resourceId,
      timestamp: new Date().toISOString(),
      details: log.details || '',
      changes: log.changes || {},
      ip: log.ip || 'server-internal'
    };

    try {
      await db.collection('audit_logs').doc(logId).set(fullLog);
    } catch (err: any) {
      console.error(`[AUDIT WRITE ERROR] ${fullLog.action} (${fullLog.resource}:${fullLog.resourceId}):`, err?.message || err);
    }
    return fullLog;
  }

  return {
    findDocByUidOrEmail,
    recordAuditLog
  };
}
