import type { Request } from 'express';

export type SystemRole = 'athlete' | 'coach' | 'nutritionist' | 'doctor' | 'admin';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  role: SystemRole;
  isAdmin: boolean;
  isMaster: boolean;
  athleteId?: string;
  prescriberId?: string;
  assignedAthleteIds?: string[];
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  requestId?: string;
}

export interface ServerDependencies {
  db?: any;
  auth?: any;
  storage?: any;
  identityToolkit?: (endpoint: string, payload: Record<string, any>) => Promise<any>;
}

export interface AuditLogInput {
  actorUid: string;
  actorEmail?: string;
  action: string;
  resource: string;
  resourceId: string;
  details?: string;
  changes?: Record<string, any>;
  ip?: string;
}

export interface FirestoreHelpers {
  findDocByUidOrEmail: (
    collectionName: 'prescribers' | 'athletes',
    uid: string,
    email?: string
  ) => Promise<Record<string, any> | null>;
  recordAuditLog: (log: AuditLogInput) => Promise<Record<string, any>>;
}
