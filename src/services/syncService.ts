import {
  CloudSyncStatus,
  PendingSyncItem,
  SyncEntityDomain,
  PrescriberProfile,
  AthleteProfile,
  LibraryExercise,
  SupplementItem,
  NutritionPlan,
  WorkoutSplit
} from '../types';
import { db, auth } from '../lib/firebase';
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  where,
  Firestore
} from 'firebase/firestore';

export interface PathValidationResult {
  isValid: boolean;
  error?: string;
  fullPath: string;
  collectionPath: string;
  documentId: string;
  segments: string[];
}

export interface DomainPathMapping {
  getCollectionPath: (athleteId: string, payload?: Record<string, any>) => string;
  getDocumentId: (entityId: string, athleteId: string, payload?: Record<string, any>) => string;
  description: string;
}

/**
 * Centralized, typed domain schema for mapping each SyncEntityDomain to a valid Firestore path.
 */
export const SYNC_DOMAIN_CONFIG: Record<SyncEntityDomain, DomainPathMapping> = {
  athlete: {
    getCollectionPath: () => 'athletes',
    getDocumentId: (entityId, athleteId) => entityId || athleteId,
    description: 'Perfil e cadastro do atleta'
  },
  prescriber_profile: {
    getCollectionPath: () => 'prescribers',
    getDocumentId: (entityId) => entityId,
    description: 'Perfil de prescritor / equipe médica e técnica'
  },
  workout_template: {
    getCollectionPath: () => 'workout_templates',
    getDocumentId: (entityId) => entityId,
    description: 'Template oficial de treinamento'
  },
  formula_template: {
    getCollectionPath: () => 'formula_templates',
    getDocumentId: (entityId) => entityId,
    description: 'Template oficial de fórmulas manipuladas'
  },
  exercise_library: {
    getCollectionPath: () => 'exercises',
    getDocumentId: (entityId) => entityId,
    description: 'Banco de dados de exercícios'
  },
  checkin_exercise_set: {
    getCollectionPath: (athleteId) => `athletes/${athleteId}/exercise_set_checkins`,
    getDocumentId: (entityId) => entityId,
    description: 'Check-in de execução de série'
  },
  checkin_meal: {
    getCollectionPath: (athleteId) => `athletes/${athleteId}/meal_checkins`,
    getDocumentId: (entityId) => entityId,
    description: 'Check-in de refeição e dieta'
  },
  checkin_supplement: {
    getCollectionPath: (athleteId) => `athletes/${athleteId}/supplement_checkins`,
    getDocumentId: (entityId) => entityId,
    description: 'Check-in de suplementação e manipulados'
  },
  checkin_anthropometric: {
    getCollectionPath: (athleteId) => `athletes/${athleteId}/anthropometric_evaluations`,
    getDocumentId: (entityId) => entityId,
    description: 'Avaliação antropométrica e fotos'
  },
  prescription_workout: {
    getCollectionPath: () => 'prescriptions/workouts/athletes',
    getDocumentId: (entityId, athleteId) => athleteId || entityId,
    description: 'Prescrição oficial de treinamento do atleta'
  },
  prescription_nutrition: {
    getCollectionPath: () => 'prescriptions/nutrition/athletes',
    getDocumentId: (entityId, athleteId) => athleteId || entityId,
    description: 'Prescrição nutricional oficial do atleta'
  },
  prescription_supplement: {
    getCollectionPath: (athleteId) => `prescriptions/supplements/athletes/${athleteId}/items`,
    getDocumentId: (entityId, athleteId, payload) => {
      // Individual document per supplement: strictly avoid using athleteId as documentId
      const docId = entityId || payload?.id;
      if (!docId || docId === athleteId) {
        return payload?.id || `sup_${Date.now()}`;
      }
      return docId;
    },
    description: 'Item de prescrição oficial de suplementação do atleta'
  }
};

/**
 * Validates any Firestore path before writing.
 * In Firestore, document paths must strictly have an EVEN number of segments (col/doc/col/doc...).
 */
export function validateFirestorePath(
  collectionPath: string,
  documentId: string
): PathValidationResult {
  if (!collectionPath || typeof collectionPath !== 'string') {
    return {
      isValid: false,
      error: 'Caminho de coleção inválido ou ausente.',
      fullPath: '',
      collectionPath: '',
      documentId: '',
      segments: []
    };
  }

  if (!documentId || typeof documentId !== 'string' || documentId.trim() === '') {
    return {
      isValid: false,
      error: 'Document ID inválido ou ausente.',
      fullPath: '',
      collectionPath: '',
      documentId: '',
      segments: []
    };
  }

  const cleanCollection = collectionPath.replace(/^\/+|\/+$/g, '').trim();
  const cleanDocId = documentId.replace(/^\/+|\/+$/g, '').trim();

  if (!cleanCollection || !cleanDocId) {
    return {
      isValid: false,
      error: 'Segmentos de caminho não podem ser vazios.',
      fullPath: '',
      collectionPath: '',
      documentId: '',
      segments: []
    };
  }

  if (cleanDocId.includes('/')) {
    return {
      isValid: false,
      error: `Document ID não pode conter barras: "${cleanDocId}"`,
      fullPath: `${cleanCollection}/${cleanDocId}`,
      collectionPath: cleanCollection,
      documentId: cleanDocId,
      segments: []
    };
  }

  const fullPath = `${cleanCollection}/${cleanDocId}`;
  const segments = fullPath.split('/').filter(Boolean);

  if (segments.length % 2 !== 0) {
    return {
      isValid: false,
      error: `Caminho do documento possui número ímpar de segmentos (${segments.length}): "${fullPath}". Documentos Firestore exigem número par de segmentos.`,
      fullPath,
      collectionPath: cleanCollection,
      documentId: cleanDocId,
      segments
    };
  }

  for (const seg of segments) {
    if (!seg || seg.length > 1500) {
      return {
        isValid: false,
        error: `Segmento de caminho excede o limite de caracteres: "${seg}"`,
        fullPath,
        collectionPath: cleanCollection,
        documentId: cleanDocId,
        segments
      };
    }
  }

  return {
    isValid: true,
    fullPath,
    collectionPath: cleanCollection,
    documentId: cleanDocId,
    segments
  };
}

/**
 * Resolves collection, documentId and fullPath for a given domain and pending item.
 */
export function resolveFirestorePathForDomain(
  domain: SyncEntityDomain,
  entityId: string,
  athleteId: string = 'ath_01',
  payload: Record<string, any> = {}
): PathValidationResult {
  const config = SYNC_DOMAIN_CONFIG[domain];
  if (!config) {
    return {
      isValid: false,
      error: `Domínio de sincronização não mapeado no schema centralizado: "${domain}"`,
      fullPath: '',
      collectionPath: '',
      documentId: '',
      segments: []
    };
  }

  const effectiveAthleteId = payload.athleteId || athleteId || 'ath_01';
  const collectionPath = config.getCollectionPath(effectiveAthleteId, payload);
  const docId = config.getDocumentId(entityId, effectiveAthleteId, payload);

  return validateFirestorePath(collectionPath, docId);
}

export interface FirestoreDocumentPayload {
  collection: string;
  documentId: string;
  fullPath: string;
  athleteId: string;
  domain: SyncEntityDomain;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  data: Record<string, any>;
  metadata: {
    clientTimestamp: number;
    syncedAt: number;
    syncVersion: number;
    platform: string;
    status: 'SYNCED';
  };
}

export interface SyncItemResult {
  itemId: string;
  domain: SyncEntityDomain;
  entityId: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
  fullPath: string;
  status: 'CONFIRMED' | 'FAILED' | 'SKIPPED_BACKOFF' | 'INVALID_PATH';
  error?: string;
  syncedAt?: number;
}

export interface SyncFlushResult {
  success: boolean;
  syncedCount: number;
  failedCount: number;
  totalAttempted: number;
  results: SyncItemResult[];
}

export interface SyncLogEntry {
  id: string;
  timestamp: string;
  type: 'ONLINE' | 'OFFLINE' | 'SYNC_START' | 'SYNC_SUCCESS' | 'SYNC_ERROR' | 'ENQUEUE' | 'RETRY_SCHEDULED';
  message: string;
  domain?: SyncEntityDomain;
  collection?: string;
  documentId?: string;
  payloadSummary?: string;
  syncedCount?: number;
  errorCount?: number;
}

export type SyncErrorCategory = 'RATE_LIMIT' | 'PERMISSION' | 'TRANSIENT' | 'FATAL';

export interface ExponentialBackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
  maxRetries?: number;
}

export interface BackoffRetryConfig extends ExponentialBackoffOptions {
  operationName?: string;
  onRetry?: (attempt: number, delayMs: number, error: any, category: SyncErrorCategory) => void;
}

/**
 * Classifies Firestore or network errors into resilient error categories:
 * - RATE_LIMIT: Resource exhausted, too many requests, quota exceeded, 429
 * - PERMISSION: Missing or insufficient permissions, permission-denied, 403
 * - TRANSIENT: Temporary unavailability, timeout, network failure
 * - FATAL: Invalid arguments, schema or malformed request
 */
export function classifySyncError(error: any): SyncErrorCategory {
  if (!error) return 'TRANSIENT';
  const code = (error.code || error.status || '').toString().toLowerCase();
  const message = (error.message || String(error)).toLowerCase();

  // Rate Limits / Quotas
  if (
    code.includes('resource-exhausted') ||
    code.includes('429') ||
    message.includes('quota') ||
    message.includes('rate limit') ||
    message.includes('too many requests') ||
    message.includes('resource-exhausted') ||
    message.includes('resource exhausted') ||
    message.includes('exceeded quota')
  ) {
    return 'RATE_LIMIT';
  }

  // Permission Denied / Security Rules / Token Propagation
  if (
    code.includes('permission-denied') ||
    code.includes('unauthorized') ||
    code.includes('403') ||
    message.includes('permission') ||
    message.includes('insufficient permissions') ||
    message.includes('permission-denied') ||
    message.includes('acesso negado') ||
    message.includes('unauthorized')
  ) {
    return 'PERMISSION';
  }

  // Transient / Network / Deadline
  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network') ||
    code.includes('cancelled') ||
    code.includes('aborted') ||
    message.includes('network') ||
    message.includes('timeout') ||
    message.includes('connection') ||
    message.includes('unavailable') ||
    message.includes('failed to fetch')
  ) {
    return 'TRANSIENT';
  }

  // Fatal validation errors
  if (
    code.includes('invalid-argument') ||
    code.includes('not-found') ||
    code.includes('already-exists') ||
    message.includes('invalid document')
  ) {
    return 'FATAL';
  }

  return 'TRANSIENT';
}

/**
 * Calculates exponential backoff delay with jitter tailored for each error category:
 * - RATE_LIMIT: Higher initial base (2000ms), ceiling at 60s
 * - PERMISSION: Base (2000ms), ceiling at 90s (allowing auth session / claims to refresh)
 * - TRANSIENT: Base (1000ms), ceiling at 30s
 */
export function calculateExponentialBackoffDelay(
  retryCount: number,
  category: SyncErrorCategory,
  customOptions?: ExponentialBackoffOptions
): number {
  let baseDelay = customOptions?.baseDelayMs;
  let maxDelay = customOptions?.maxDelayMs;
  let jitterMax = customOptions?.jitterMs;

  if (!baseDelay) {
    switch (category) {
      case 'RATE_LIMIT':
        baseDelay = 2000;
        maxDelay = maxDelay ?? 60000;
        jitterMax = jitterMax ?? 500;
        break;
      case 'PERMISSION':
        baseDelay = 2000;
        maxDelay = maxDelay ?? 90000;
        jitterMax = jitterMax ?? 500;
        break;
      case 'TRANSIENT':
      default:
        baseDelay = 1000;
        maxDelay = maxDelay ?? 30000;
        jitterMax = jitterMax ?? 300;
        break;
    }
  }

  // Formula: baseDelay * 2^(retryCount - 1)
  // retryCount is 1-indexed (item.retryCount starts at 1 upon first failure)
  const exponent = Math.max(0, retryCount - 1);
  const calculated = baseDelay * Math.pow(2, exponent);
  const capped = Math.min(calculated, maxDelay || 60000);
  const jitter = Math.floor(Math.random() * (jitterMax ?? 300));

  return capped + jitter;
}

/**
 * Executes a Firestore asynchronous operation wrapped in an exponential backoff retry loop.
 * Automatically handles rate limits and permission issues (triggering token refresh if needed).
 */
export async function executeWithExponentialBackoff<T>(
  operation: () => Promise<T>,
  config?: BackoffRetryConfig
): Promise<T> {
  const maxRetries = config?.maxRetries ?? 3;
  let attempt = 0;

  while (true) {
    try {
      return await operation();
    } catch (err: any) {
      attempt++;
      const category = classifySyncError(err);

      // Do not retry fatal errors or if retries exhausted
      if (category === 'FATAL' || attempt > maxRetries) {
        throw err;
      }

      // If permission error and user is logged in, attempt silent token refresh
      if (category === 'PERMISSION' && auth?.currentUser) {
        try {
          await auth.currentUser.getIdToken(true);
        } catch {
          // Ignore refresh failure and continue to backoff
        }
      }

      const delayMs = calculateExponentialBackoffDelay(attempt, category, config);
      if (config?.onRetry) {
        config.onRetry(attempt, delayMs, err, category);
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export type SyncEventListener = (status: CloudSyncStatus, log?: SyncLogEntry) => void;

export const STORAGE_QUEUE_KEY = 'lm_team_checkin_sync_queue_v1';
export const STORAGE_LOGS_KEY = 'lm_team_sync_logs_v1';

/**
 * Generates a stable key for grouping mutations and resolving conflicts per entity.
 */
export function getEntityKey(
  domain: SyncEntityDomain,
  entityId: string,
  athleteId: string = 'ath_01'
): string {
  return `${domain}:${entityId}:${athleteId || 'global'}`;
}

export class SyncService {
  private isOnline: boolean = true;
  private isSyncing: boolean = false;
  private syncPromise: Promise<SyncFlushResult> | null = null;
  private hasPendingFlushRequest: boolean = false;
  private retryTimeoutId: any = null;
  private lastSyncedAt: string | null = null;
  private cloudProvider: 'Supabase' | 'Firestore' = 'Firestore';
  private prescriptionVersion: number = 4;
  private queue: PendingSyncItem[] = [];
  private logs: SyncLogEntry[] = [];
  private listeners: Set<SyncEventListener> = new Set();
  private initialized: boolean = false;
  private customDb: Firestore | null = null;
  private customStorage: Storage | null = null;
  private lastSyncedCount: number = 0;
  private rateLimitUntil: number = 0;
  private backendPlansCache = new Map<
    string,
    {
      expiresAt: number;
      promise: Promise<{
        nutritionPlan: NutritionPlan | null;
        workoutSplits: WorkoutSplit[];
        supplements: SupplementItem[];
      } | null>;
    }
  >();

  constructor(customDb?: Firestore | null, customStorage?: Storage | null) {
    if (customDb !== undefined) {
      this.customDb = customDb;
    }
    if (customStorage !== undefined) {
      this.customStorage = customStorage;
    }
    this.loadPersistedState();
    this.initNetworkListeners();
  }

  public setCustomDb(dbInstance: Firestore | null) {
    this.customDb = dbInstance;
  }

  public setCustomStorage(storageInstance: Storage | null) {
    this.customStorage = storageInstance;
    this.loadPersistedState();
  }

  private getEffectiveDb(): Firestore | null {
    return this.customDb !== null ? this.customDb : db;
  }

  public invalidateBackendPlansCache(athleteId?: string): void {
    if (athleteId) {
      this.backendPlansCache.delete(athleteId);
    } else {
      this.backendPlansCache.clear();
    }
  }

  private async fetchAthletePlansFromBackend(athleteId: string): Promise<{
    nutritionPlan: NutritionPlan | null;
    workoutSplits: WorkoutSplit[];
    supplements: SupplementItem[];
  } | null> {
    const currentUser = auth?.currentUser;
    if (!currentUser || !athleteId || typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return null;
    }

    const now = Date.now();
    const cached = this.backendPlansCache.get(athleteId);
    if (cached && cached.expiresAt > now) {
      return cached.promise;
    }

    const promise = (async () => {
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch(`/api/athletes/${encodeURIComponent(athleteId)}/plans`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          this.backendPlansCache.delete(athleteId);
          return null;
        }
        const data = await res.json();
        return {
          nutritionPlan: data?.nutritionPlan && Array.isArray(data.nutritionPlan.meals)
            ? (data.nutritionPlan as NutritionPlan)
            : null,
          workoutSplits: Array.isArray(data?.workoutSplits) ? (data.workoutSplits as WorkoutSplit[]) : [],
          supplements: Array.isArray(data?.supplements) ? (data.supplements as SupplementItem[]) : []
        };
      } catch {
        this.backendPlansCache.delete(athleteId);
        return null;
      }
    })();

    this.backendPlansCache.set(athleteId, {
      expiresAt: now + 2000,
      promise
    });

    return promise;
  }

  private async persistPrescriptionViaBackend(
    domain: 'prescription_nutrition' | 'prescription_workout' | 'prescription_supplement',
    athleteId: string,
    docId: string,
    operation: 'INSERT' | 'UPDATE' | 'DELETE',
    data: Record<string, any>
  ): Promise<boolean> {
    const currentUser = auth?.currentUser;
    if (!currentUser || !athleteId || typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return false;
    }

    try {
      const token = await currentUser.getIdToken();
      let url = '';
      let method: 'PUT' | 'DELETE' = 'PUT';
      let body: string | undefined;

      if (domain === 'prescription_nutrition') {
        url = `/api/athletes/${encodeURIComponent(athleteId)}/nutrition`;
        body = JSON.stringify(data);
      } else if (domain === 'prescription_workout') {
        url = `/api/athletes/${encodeURIComponent(athleteId)}/workouts`;
        body = JSON.stringify(Array.isArray(data) ? { splits: data, athleteId } : data);
      } else {
        const itemId = docId || data?.id;
        if (!itemId) return false;
        url = `/api/athletes/${encodeURIComponent(athleteId)}/supplements/${encodeURIComponent(itemId)}`;
        if (operation === 'DELETE') {
          method = 'DELETE';
        } else {
          body = JSON.stringify(data);
        }
      }

      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body ? { body } : {})
      });
      if (!res.ok) {
        return false;
      }
      this.invalidateBackendPlansCache(athleteId);
      return true;
    } catch {
      return false;
    }
  }

  private async persistAthleteViaBackend(
    athleteId: string,
    data: Record<string, any>
  ): Promise<boolean> {
    const currentUser = auth?.currentUser;
    if (!currentUser || !athleteId || typeof window === 'undefined' || typeof window.fetch !== 'function') {
      return false;
    }

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch(`/api/athletes/${encodeURIComponent(athleteId)}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private getStorage(): Storage | null {
    if (this.customStorage) return this.customStorage;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        return window.localStorage;
      }
      if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
        return (globalThis as any).localStorage;
      }
    } catch {
      return null;
    }
    return null;
  }

  private initNetworkListeners() {
    if (typeof window === 'undefined' || this.initialized) return;

    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      this.isOnline = navigator.onLine;
    }

    window.addEventListener('online', () => {
      this.handleNetworkChange(true, 'Rede do dispositivo restabelecida (evento nativo online)');
    });

    window.addEventListener('offline', () => {
      this.handleNetworkChange(false, 'Dispositivo desconectado da rede (evento nativo offline)');
    });

    this.initialized = true;
  }

  public loadPersistedState() {
    try {
      const storage = this.getStorage();
      if (storage) {
        const storedQueue = storage.getItem(STORAGE_QUEUE_KEY);
        if (storedQueue) {
          const parsed = JSON.parse(storedQueue);
          if (Array.isArray(parsed)) {
            this.queue = parsed;
          }
        }
        const storedLogs = storage.getItem(STORAGE_LOGS_KEY);
        if (storedLogs) {
          const parsed = JSON.parse(storedLogs);
          if (Array.isArray(parsed)) {
            this.logs = parsed;
          }
        }
      }
    } catch {
      this.queue = [];
      this.logs = [];
    }
  }

  public persistState() {
    try {
      const storage = this.getStorage();
      if (storage) {
        storage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(this.queue));
        storage.setItem(STORAGE_LOGS_KEY, JSON.stringify(this.logs.slice(0, 50)));
      }
    } catch {
      // ignore storage quota or private browsing errors
    }
  }

  public subscribe(listener: SyncEventListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(log?: SyncLogEntry) {
    if (log) {
      this.logs = [log, ...this.logs.slice(0, 49)];
    }
    this.persistState();
    const status = this.getStatus();
    this.listeners.forEach((listener) => {
      try {
        listener(status, log);
      } catch (err) {
        console.error('Error in sync listener:', err);
      }
    });
  }

  public getStatus(): CloudSyncStatus {
    const errorCount = this.queue.filter((item) => (item.retryCount || 0) > 0).length;

    return {
      isOnline: this.isOnline,
      isSyncing: this.isSyncing,
      lastSyncedAt: this.lastSyncedAt,
      pendingCount: this.queue.length,
      syncedCount: this.lastSyncedCount,
      errorCount,
      cloudProvider: this.cloudProvider,
      prescriptionVersion: this.prescriptionVersion,
      checkInSyncQueue: [...this.queue]
    };
  }

  public getLogs(): SyncLogEntry[] {
    return [...this.logs];
  }

  public setCloudProvider(provider: 'Supabase' | 'Firestore') {
    this.cloudProvider = provider;
    this.notify({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('pt-BR'),
      type: 'SYNC_START',
      message: `Provedor de nuvem alterado para ${provider}.`
    });
  }

  public handleNetworkChange(isOnline: boolean, reason?: string) {
    const previousState = this.isOnline;
    this.isOnline = isOnline;
    const timeStr = new Date().toLocaleTimeString('pt-BR');

    this.cancelAutomaticRetry();

    if (!previousState && isOnline) {
      const log: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: timeStr,
        type: 'ONLINE',
        message: reason || 'Conexão restabelecida. Disparando sincronização com Firestore...'
      };
      this.notify(log);
      this.flushPendingQueueToFirestore();
    } else if (previousState && !isOnline) {
      const log: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: timeStr,
        type: 'OFFLINE',
        message: reason || 'Modo offline ativado. Alterações serão sincronizadas quando a conexão retornar.'
      };
      this.notify(log);
    } else {
      this.notify();
    }
  }

  public setOnline(isOnline: boolean) {
    this.handleNetworkChange(
      isOnline,
      isOnline
        ? 'Modo Online ativado pelo usuário. Iniciando envio de deltas para Firebase Firestore.'
        : 'Modo Offline ativado pelo usuário. Mutações enfileiradas na tabela sync_queue.'
    );
  }

  /**
   * Applies explicit conflict policy (Last-Write-Wins per entity and failure superseding).
   */
  private applyConflictPolicyOnEnqueue(newItem: PendingSyncItem, athleteId: string): void {
    const targetKey = getEntityKey(newItem.domain, newItem.entityId, athleteId);

    const existingIndex = this.queue.findIndex((item) => {
      let itemAth = 'ath_01';
      try {
        const parsed = JSON.parse(item.payloadJson);
        itemAth = parsed.athleteId || 'ath_01';
      } catch {}
      return getEntityKey(item.domain, item.entityId, itemAth) === targetKey;
    });

    if (existingIndex >= 0) {
      const existingItem = this.queue[existingIndex];

      // Case 1: Old failure followed by more recent edit (falha antiga seguida de edição mais recente)
      if ((existingItem.retryCount || 0) > 0 || existingItem.lastError) {
        if (existingItem.operation === 'INSERT' && newItem.operation === 'UPDATE') {
          newItem.operation = 'INSERT';
        }
        // Remove stale failed mutation, clear its backoff delay and error
        this.queue.splice(existingIndex, 1);
        this.queue.push(newItem);
        return;
      }

      // Case 2: Offline edits for the same entity (duas edições offline - Last-Write-Wins)
      if (newItem.operation === 'DELETE') {
        this.queue.splice(existingIndex, 1);
        this.queue.push(newItem);
        return;
      }

      if (existingItem.operation === 'INSERT' && newItem.operation === 'UPDATE') {
        newItem.operation = 'INSERT';
        try {
          const prevData = JSON.parse(existingItem.payloadJson);
          const nextData = JSON.parse(newItem.payloadJson);
          newItem.payloadJson = JSON.stringify({ ...prevData, ...nextData, athleteId });
        } catch {}
        this.queue.splice(existingIndex, 1);
        this.queue.push(newItem);
        return;
      }

      if (existingItem.operation === 'UPDATE' && newItem.operation === 'UPDATE') {
        try {
          const prevData = JSON.parse(existingItem.payloadJson);
          const nextData = JSON.parse(newItem.payloadJson);
          newItem.payloadJson = JSON.stringify({ ...prevData, ...nextData, athleteId });
        } catch {}
        this.queue.splice(existingIndex, 1);
        this.queue.push(newItem);
        return;
      }
    }

    // Default: append to queue in FIFO chronological order
    this.queue.push(newItem);
  }

  public enqueueMutation(
    domain: SyncEntityDomain,
    entityId: string,
    payload: any,
    athleteId: string = 'ath_01',
    operation: 'INSERT' | 'UPDATE' | 'DELETE' = 'UPDATE',
    autoFlush: boolean = true
  ): PendingSyncItem {
    // Envelope operation extraction & sanitization
    const effectiveOperation: 'INSERT' | 'UPDATE' | 'DELETE' =
      operation !== 'UPDATE'
        ? operation
        : payload?.operation === 'DELETE'
        ? 'DELETE'
        : payload?.operation === 'INSERT'
        ? 'INSERT'
        : 'UPDATE';

    const cleanPayload =
      typeof payload === 'object' && payload !== null ? { ...payload } : { raw: payload };
    if ('operation' in cleanPayload) {
      delete cleanPayload.operation;
    }

    const newItem: PendingSyncItem = {
      id: `sync_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      entityId,
      domain,
      operation: effectiveOperation,
      payloadJson: JSON.stringify({ ...cleanPayload, athleteId }),
      createdAt: Date.now(),
      retryCount: 0
    };

    // Apply explicit conflict resolution policy per entity
    this.applyConflictPolicyOnEnqueue(newItem, athleteId);

    const timeStr = new Date().toLocaleTimeString('pt-BR');
    const log: SyncLogEntry = {
      id: `log_${Date.now()}`,
      timestamp: timeStr,
      type: 'ENQUEUE',
      domain,
      documentId: entityId,
      message: `Mutação salva localmente e adicionada à fila sync_queue (${domain} - ${effectiveOperation}).`,
      payloadSummary: JSON.stringify(cleanPayload).substring(0, 80)
    };

    this.notify(log);

    if (autoFlush && this.isOnline) {
      this.flushPendingQueueToFirestore().catch((err) => {
        console.warn('Auto flush error:', err);
      });
    }

    return newItem;
  }

  /**
   * Maps a pending sync item to a validated FirestoreDocumentPayload
   */
  public mapItemToFirestoreDoc(item: PendingSyncItem): {
    payload?: FirestoreDocumentPayload;
    validation: PathValidationResult;
  } {
    let parsedPayload: Record<string, any>;
    try {
      parsedPayload = JSON.parse(item.payloadJson);
    } catch {
      parsedPayload = { raw: item.payloadJson };
    }

    const athleteId = parsedPayload.athleteId || 'ath_01';
    const validation = resolveFirestorePathForDomain(
      item.domain,
      item.entityId || item.id,
      athleteId,
      parsedPayload
    );

    if (!validation.isValid) {
      return { validation };
    }

    const docPayload: FirestoreDocumentPayload = {
      collection: validation.collectionPath,
      documentId: validation.documentId,
      fullPath: validation.fullPath,
      athleteId,
      domain: item.domain,
      operation: item.operation,
      data: parsedPayload,
      metadata: {
        clientTimestamp: item.createdAt,
        syncedAt: Date.now(),
        syncVersion: this.prescriptionVersion,
        platform: 'LM Team Web PWA',
        status: 'SYNCED'
      }
    };

    return { payload: docPayload, validation };
  }

  /**
   * Resolves any in-queue conflicts before batch processing.
   * If an entity has an older failed item followed by a newer item, the newer item supersedes the failed item.
   */
  public resolveEntityConflictsInQueue(): void {
    const entityLatestMap = new Map<string, { item: PendingSyncItem; index: number }>();
    const indicesToRemove = new Set<number>();

    for (let i = 0; i < this.queue.length; i++) {
      const item = this.queue[i];
      let itemAth = 'ath_01';
      try {
        const parsed = JSON.parse(item.payloadJson);
        itemAth = parsed.athleteId || 'ath_01';
      } catch {}
      const key = getEntityKey(item.domain, item.entityId, itemAth);

      if (!entityLatestMap.has(key)) {
        entityLatestMap.set(key, { item, index: i });
      } else {
        const prev = entityLatestMap.get(key)!;
        if ((prev.item.retryCount || 0) > 0 && item.createdAt >= prev.item.createdAt) {
          indicesToRemove.add(prev.index);
          entityLatestMap.set(key, { item, index: i });
        }
      }
    }

    if (indicesToRemove.size > 0) {
      this.queue = this.queue.filter((_, idx) => !indicesToRemove.has(idx));
    }
  }

  /**
   * Flushes the pending queue to Firestore with controlled individual confirmation,
   * continuous processing of newly arrived pendings, and automatic resumption of retries.
   */
  public async flushPendingQueueToFirestore(options?: {
    forceRetry?: boolean;
    useBatch?: boolean;
  }): Promise<SyncFlushResult> {
    if (this.isSyncing) {
      this.hasPendingFlushRequest = true;
      if (this.syncPromise) {
        return this.syncPromise;
      }
    }

    this.syncPromise = this.runFlushLoop(options);
    try {
      const result = await this.syncPromise;
      return result;
    } finally {
      this.syncPromise = null;
      this.isSyncing = false;
    }
  }

  /**
   * Loops while there are eligible items, processing batches sequentially and draining new pendings.
   */
  private async runFlushLoop(options?: {
    forceRetry?: boolean;
    useBatch?: boolean;
  }): Promise<SyncFlushResult> {
    if (!this.isOnline) {
      return {
        success: false,
        syncedCount: 0,
        failedCount: this.queue.length,
        totalAttempted: 0,
        results: []
      };
    }

    this.isSyncing = true;
    const allResults: SyncItemResult[] = [];
    let totalSynced = 0;
    let finalFailedCount = 0;
    let totalAttempted = 0;

    try {
      while (this.isOnline) {
        this.hasPendingFlushRequest = false;
        const batchResult = await this.performFlushBatch(options);

        totalSynced += batchResult.syncedCount;
        finalFailedCount = batchResult.failedCount;
        totalAttempted += batchResult.totalAttempted;
        allResults.push(...batchResult.results);

        if (!this.isOnline) break;

        const now = Date.now();
        if (this.rateLimitUntil && now < this.rateLimitUntil) {
          break;
        }

        // Check if new eligible items arrived during this batch
        const hasEligibleRemaining = this.queue.some((item) => {
          if (options?.forceRetry) return true;
          return !item.nextRetryAt || now >= item.nextRetryAt;
        });

        if (!hasEligibleRemaining && !this.hasPendingFlushRequest) {
          break;
        }
      }
    } finally {
      this.isSyncing = false;
      this.scheduleAutomaticRetry();
    }

    return {
      success: finalFailedCount === 0 && (totalSynced > 0 || totalAttempted === 0),
      syncedCount: totalSynced,
      failedCount: finalFailedCount,
      totalAttempted,
      results: allResults
    };
  }

  /**
   * Executes a single batch of eligible items in strict chronological order per entity.
   */
  private async performFlushBatch(options?: {
    forceRetry?: boolean;
    useBatch?: boolean;
  }): Promise<SyncFlushResult> {
    if (!this.isOnline) {
      return {
        success: false,
        syncedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        results: []
      };
    }

    if (this.queue.length === 0) {
      const now = new Date();
      this.lastSyncedAt = `Hoje às ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
      this.lastSyncedCount = 0;
      this.notify();
      return {
        success: true,
        syncedCount: 0,
        failedCount: 0,
        totalAttempted: 0,
        results: []
      };
    }

    const currentDb = this.getEffectiveDb();
    if (!currentDb) {
      const errorLog: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_ERROR',
        message: 'Instância do Firestore indisponível. Itens mantidos na fila.'
      };
      this.notify(errorLog);
      return {
        success: false,
        syncedCount: 0,
        failedCount: this.queue.length,
        totalAttempted: 0,
        results: []
      };
    }

    // Resolve any pending conflicts in queue before batch execution
    this.resolveEntityConflictsInQueue();

    const nowTimestamp = Date.now();
    const timeStr = new Date().toLocaleTimeString('pt-BR');

    // Filter items eligible for sync based on exponential backoff
    const eligibleItems: PendingSyncItem[] = [];
    const skippedItems: PendingSyncItem[] = [];

    for (const item of this.queue) {
      if (
        !options?.forceRetry &&
        item.nextRetryAt &&
        nowTimestamp < item.nextRetryAt
      ) {
        skippedItems.push(item);
      } else {
        eligibleItems.push(item);
      }
    }

    if (eligibleItems.length === 0) {
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: timeStr,
        type: 'SYNC_START',
        message: `Itens na fila aguardando intervalo de backoff exponencial (${skippedItems.length} item(ns)).`
      });
      return {
        success: true,
        syncedCount: 0,
        failedCount: skippedItems.length,
        totalAttempted: 0,
        results: []
      };
    }

    // Process mutations in chronological order per entity (FIFO)
    eligibleItems.sort((a, b) => a.createdAt - b.createdAt);

    this.notify({
      id: `log_${Date.now()}`,
      timestamp: timeStr,
      type: 'SYNC_START',
      message: `Iniciando sincronização de ${eligibleItems.length} mutação(ões) com confirmação real no Firestore...`,
      syncedCount: eligibleItems.length
    });

    const confirmedItemIds = new Set<string>();
    const confirmedDomains = new Set<SyncEntityDomain>();
    const results: SyncItemResult[] = [];
    let syncedCount = 0;
    let failedCount = 0;

    // Controlled individual write execution
    for (const item of eligibleItems) {
      const { payload, validation } = this.mapItemToFirestoreDoc(item);

      if (!validation.isValid || !payload) {
        const errorMsg = validation.error || 'Validação de caminho falhou';
        item.retryCount = (item.retryCount || 0) + 1;
        item.lastError = errorMsg;
        item.lastErrorMessage = errorMsg;

        const baseDelay = Math.min(1000 * Math.pow(2, item.retryCount), 60000);
        item.nextRetryAt = Date.now() + baseDelay;

        failedCount++;
        results.push({
          itemId: item.id,
          domain: item.domain,
          entityId: item.entityId,
          operation: item.operation,
          fullPath: validation.fullPath,
          status: 'INVALID_PATH',
          error: errorMsg
        });
        continue;
      }

      try {
        const docRef = doc(currentDb, validation.collectionPath, validation.documentId);

        if (item.operation === 'DELETE') {
          await deleteDoc(docRef);
        } else {
          await setDoc(
            docRef,
            {
              ...payload.data,
              _syncMetadata: payload.metadata
            },
            { merge: true }
          );
        }

        // CONFIRMED by Firestore
        confirmedItemIds.add(item.id);
        confirmedDomains.add(item.domain);
        if (item.domain.startsWith('prescription_')) {
          this.invalidateBackendPlansCache(payload.athleteId);
        }
        syncedCount++;
        item.syncedAt = Date.now();

        results.push({
          itemId: item.id,
          domain: item.domain,
          entityId: item.entityId,
          operation: item.operation,
          fullPath: validation.fullPath,
          status: 'CONFIRMED',
          syncedAt: item.syncedAt
        });
      } catch (writeErr: any) {
        const errorMsg = writeErr?.message || String(writeErr);
        const category = classifySyncError(writeErr);

        if (
          category === 'PERMISSION' &&
          (item.domain === 'prescription_nutrition' ||
            item.domain === 'prescription_workout' ||
            item.domain === 'prescription_supplement')
        ) {
          const backendOk = await this.persistPrescriptionViaBackend(
            item.domain,
            payload.athleteId,
            validation.documentId,
            item.operation,
            payload.data
          );
          if (backendOk) {
            confirmedItemIds.add(item.id);
            confirmedDomains.add(item.domain);
            syncedCount++;
            item.syncedAt = Date.now();
            results.push({
              itemId: item.id,
              domain: item.domain,
              entityId: item.entityId,
              operation: item.operation,
              fullPath: validation.fullPath,
              status: 'CONFIRMED',
              syncedAt: item.syncedAt
            });
            continue;
          }
        }

        if (category === 'PERMISSION' && item.domain === 'athlete' && item.operation !== 'DELETE') {
          const backendOk = await this.persistAthleteViaBackend(
            validation.documentId,
            payload.data
          );
          if (backendOk) {
            confirmedItemIds.add(item.id);
            confirmedDomains.add(item.domain);
            syncedCount++;
            item.syncedAt = Date.now();
            results.push({
              itemId: item.id,
              domain: item.domain,
              entityId: item.entityId,
              operation: item.operation,
              fullPath: validation.fullPath,
              status: 'CONFIRMED',
              syncedAt: item.syncedAt
            });
            continue;
          }
        }

        item.retryCount = (item.retryCount || 0) + 1;
        item.lastError = errorMsg;
        item.lastErrorMessage = errorMsg;

        // If permission error and user is authenticated, trigger silent token refresh
        if (category === 'PERMISSION' && auth?.currentUser) {
          auth.currentUser.getIdToken(true).catch(() => {});
        }

        const baseDelay = calculateExponentialBackoffDelay(item.retryCount, category);
        item.nextRetryAt = Date.now() + baseDelay;

        failedCount++;
        results.push({
          itemId: item.id,
          domain: item.domain,
          entityId: item.entityId,
          operation: item.operation,
          fullPath: validation.fullPath,
          status: 'FAILED',
          error: errorMsg
        });

        // If rate limit error occurs, pause remaining batch execution early to prevent cascading quota exhaustion
        if (category === 'RATE_LIMIT') {
          this.rateLimitUntil = Date.now() + baseDelay;
          this.notify({
            id: `log_${Date.now()}`,
            timestamp: new Date().toLocaleTimeString('pt-BR'),
            type: 'SYNC_ERROR',
            message: `Limite de taxa (rate limit / quota) atingido no Firestore. Pausando lote com backoff exponencial (~${Math.ceil(baseDelay / 1000)}s).`,
            errorCount: 1
          });
          break;
        }
      }
    }

    // REMOVE ONLY CONFIRMED ITEMS FROM QUEUE
    this.queue = this.queue.filter((item) => !confirmedItemIds.has(item.id));
    this.lastSyncedCount = syncedCount;

    if (syncedCount > 0) {
      const now = new Date();
      this.lastSyncedAt = `Hoje às ${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;
    }

    if (failedCount === 0 && syncedCount > 0) {
      const successLog: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        ...(confirmedDomains.size === 1 ? { domain: Array.from(confirmedDomains)[0] } : {}),
        message: `Sincronização confirmada! ${syncedCount} documento(s) gravados com sucesso no Firestore.`,
        syncedCount,
        errorCount: 0
      };
      this.notify(successLog);
      if (confirmedDomains.size > 1) {
        for (const confirmedDomain of confirmedDomains) {
          if (confirmedDomain.startsWith('prescription_')) {
            this.notify({
              id: `log_${Date.now()}_${confirmedDomain}`,
              timestamp: new Date().toLocaleTimeString('pt-BR'),
              type: 'SYNC_SUCCESS',
              domain: confirmedDomain,
              message: `Sincronização confirmada (${confirmedDomain}).`
            });
          }
        }
      }
    } else if (syncedCount > 0 && failedCount > 0) {
      const partialLog: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_ERROR',
        message: `Sincronização parcial: ${syncedCount} confirmado(s), ${failedCount} com erro mantido(s) na fila com backoff exponencial.`,
        syncedCount,
        errorCount: failedCount
      };
      this.notify(partialLog);
    } else if (failedCount > 0) {
      const errorLog: SyncLogEntry = {
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_ERROR',
        message: `Falha na sincronização de ${failedCount} item(ns). Fila mantida com agendamento de retry exponencial.`,
        syncedCount: 0,
        errorCount: failedCount
      };
      this.notify(errorLog);
    } else {
      this.notify();
    }

    return {
      success: failedCount === 0 && syncedCount > 0,
      syncedCount,
      failedCount,
      totalAttempted: eligibleItems.length,
      results
    };
  }

  /**
   * Schedules automatic resumption of retries when eligible items reach their backoff expiration.
   */
  public scheduleAutomaticRetry(): void {
    if (this.retryTimeoutId) {
      clearTimeout(this.retryTimeoutId);
      this.retryTimeoutId = null;
    }

    if (!this.isOnline || this.queue.length === 0) {
      return;
    }

    const now = Date.now();
    const candidateTimes: number[] = [];
    if (this.rateLimitUntil && this.rateLimitUntil > now) {
      candidateTimes.push(this.rateLimitUntil);
    }
    const itemsWaiting = this.queue.filter(
      (item) => (item.retryCount || 0) > 0 && item.nextRetryAt && item.nextRetryAt > now
    );
    for (const item of itemsWaiting) {
      if (item.nextRetryAt) candidateTimes.push(item.nextRetryAt);
    }

    if (candidateTimes.length === 0) {
      return;
    }

    const earliestRetryAt = Math.min(...candidateTimes);
    const delayMs = Math.max(50, earliestRetryAt - now);

    const timeStr = new Date(earliestRetryAt).toLocaleTimeString('pt-BR');
    const scheduledCount = itemsWaiting.length || this.queue.length;
    this.notify({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('pt-BR'),
      type: 'RETRY_SCHEDULED',
      message: `Retomada automática de retry agendada para ${timeStr} (~${Math.ceil(delayMs / 1000)}s) para ${scheduledCount} item(ns).`
    });

    this.retryTimeoutId = setTimeout(() => {
      this.retryTimeoutId = null;
      if (this.isOnline && this.queue.length > 0) {
        this.flushPendingQueueToFirestore().catch((err) => {
          console.warn('Automatic retry flush notice:', err);
        });
      }
    }, delayMs);
  }

  /**
   * Cancels any pending automatic retry timer.
   */
  public cancelAutomaticRetry(): void {
    if (this.retryTimeoutId) {
      clearTimeout(this.retryTimeoutId);
      this.retryTimeoutId = null;
    }
  }

  /**
   * Carrega todos os suplementos prescritos para o atleta do Firestore.
   * Coleção: prescriptions/supplements/athletes/{athleteId}/items
   */
  public async loadSupplementsFromFirestore(athleteId: string): Promise<SupplementItem[]> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId) return [];

    if (currentDb) {
      try {
        const collectionPath = `prescriptions/supplements/athletes/${athleteId}/items`;
        const snap = await getDocs(collection(currentDb, collectionPath));
        const list: SupplementItem[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data) {
            list.push({ id: docSnap.id, ...data } as SupplementItem);
          }
        });
        if (list.length > 0) return list;
      } catch (err) {
        console.warn(`Could not load supplements for athlete ${athleteId} from Firestore:`, err);
      }
    }

    const backendPlans = await this.fetchAthletePlansFromBackend(athleteId);
    return backendPlans?.supplements || [];
  }

  /**
   * Salva individualmente um suplemento prescrito no Firestore.
   */
  public async saveSupplementToFirestore(athleteId: string, supplement: SupplementItem): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId || !supplement.id) return false;

    const validation = validateFirestorePath(
      `prescriptions/supplements/athletes/${athleteId}/items`,
      supplement.id
    );
    if (!validation.isValid) {
      console.warn('Invalid supplement path:', validation.error);
      return false;
    }

    if (currentDb) {
      try {
        await executeWithExponentialBackoff(
          () => setDoc(doc(currentDb, validation.collectionPath, validation.documentId), supplement, { merge: true }),
          { operationName: `saveSupplement-${supplement.id}`, maxRetries: 2 }
        );
        this.invalidateBackendPlansCache(athleteId);
        this.notify({
          id: `log_${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('pt-BR'),
          type: 'SYNC_SUCCESS',
          domain: 'prescription_supplement',
          message: `Suplemento "${supplement.name}" salvo no Firestore para o atleta ${athleteId}.`
        });
        return true;
      } catch (err) {
        console.warn(`Error saving supplement ${supplement.id} to Firestore:`, err);
      }
    }

    const fallbackOk = await this.persistPrescriptionViaBackend(
      'prescription_supplement',
      athleteId,
      supplement.id,
      'UPDATE',
      supplement
    );
    if (fallbackOk) {
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        domain: 'prescription_supplement',
        message: `Suplemento "${supplement.name}" salvo para o atleta ${athleteId}.`
      });
    }
    return fallbackOk;
  }

  /**
   * Remove individualmente um suplemento prescrito no Firestore.
   */
  public async deleteSupplementFromFirestore(athleteId: string, supplementId: string): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId || !supplementId) return false;

    const validation = validateFirestorePath(
      `prescriptions/supplements/athletes/${athleteId}/items`,
      supplementId
    );
    if (!validation.isValid) {
      console.warn('Invalid supplement path for deletion:', validation.error);
      return false;
    }

    if (currentDb) {
      try {
        await executeWithExponentialBackoff(
          () => deleteDoc(doc(currentDb, validation.collectionPath, validation.documentId)),
          { operationName: `deleteSupplement-${supplementId}`, maxRetries: 2 }
        );
        this.invalidateBackendPlansCache(athleteId);
        this.notify({
          id: `log_${Date.now()}`,
          timestamp: new Date().toLocaleTimeString('pt-BR'),
          type: 'SYNC_SUCCESS',
          domain: 'prescription_supplement',
          message: `Suplemento ID "${supplementId}" removido da prescrição do atleta ${athleteId}.`
        });
        return true;
      } catch (err) {
        console.warn(`Error deleting supplement ${supplementId} from Firestore:`, err);
      }
    }

    const fallbackOk = await this.persistPrescriptionViaBackend(
      'prescription_supplement',
      athleteId,
      supplementId,
      'DELETE',
      {}
    );
    if (fallbackOk) {
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        domain: 'prescription_supplement',
        message: `Suplemento ID "${supplementId}" removido da prescrição do atleta ${athleteId}.`
      });
    }
    return fallbackOk;
  }

  /**
   * Carrega o plano nutricional do atleta do Firestore.
   * Coleção: prescriptions/nutrition/athletes, docId: athleteId
   */
  public async loadNutritionPlanFromFirestore(athleteId: string): Promise<NutritionPlan | null> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId) return null;

    if (currentDb) {
      try {
        const snap = await getDoc(doc(currentDb, 'prescriptions/nutrition/athletes', athleteId));
        if (snap.exists()) {
          const data = snap.data();
          if (data && Array.isArray(data.meals)) {
            return data as NutritionPlan;
          }
        }
      } catch (err) {
        console.warn(`Could not load nutrition plan for athlete ${athleteId} from Firestore:`, err);
      }
    }

    const backendPlans = await this.fetchAthletePlansFromBackend(athleteId);
    return backendPlans?.nutritionPlan || null;
  }

  /**
   * Salva o plano nutricional do atleta no Firestore.
   */
  public async saveNutritionPlanToFirestore(athleteId: string, plan: NutritionPlan): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId || !plan) return false;

    if (currentDb) {
      try {
        await executeWithExponentialBackoff(
          () => setDoc(doc(currentDb, 'prescriptions/nutrition/athletes', athleteId), plan, { merge: true }),
          { operationName: `saveNutritionPlan-${athleteId}`, maxRetries: 2 }
        );
        this.invalidateBackendPlansCache(athleteId);
        return true;
      } catch (err) {
        console.warn(`Error saving nutrition plan for athlete ${athleteId} to Firestore:`, err);
      }
    }

    return this.persistPrescriptionViaBackend('prescription_nutrition', athleteId, athleteId, 'UPDATE', plan);
  }

  /**
   * Carrega as divisões de treino (workouts) do atleta do Firestore.
   * Coleção: prescriptions/workouts/athletes, docId: athleteId
   */
  public async loadWorkoutSplitsFromFirestore(athleteId: string): Promise<WorkoutSplit[] | null> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId) return null;

    if (currentDb) {
      try {
        const snap = await getDoc(doc(currentDb, 'prescriptions/workouts/athletes', athleteId));
        if (snap.exists()) {
          const data = snap.data();
          if (data && Array.isArray(data.splits)) {
            return data.splits as WorkoutSplit[];
          }
          if (Array.isArray(data)) {
            return data as WorkoutSplit[];
          }
        }
      } catch (err) {
        console.warn(`Could not load workouts for athlete ${athleteId} from Firestore:`, err);
      }
    }

    const backendPlans = await this.fetchAthletePlansFromBackend(athleteId);
    return backendPlans?.workoutSplits && backendPlans.workoutSplits.length > 0
      ? backendPlans.workoutSplits
      : null;
  }

  /**
   * Salva as divisões de treino do atleta no Firestore.
   */
  public async saveWorkoutSplitsToFirestore(athleteId: string, splits: WorkoutSplit[]): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!athleteId || !splits) return false;

    if (currentDb) {
      try {
        await executeWithExponentialBackoff(
          () => setDoc(doc(currentDb, 'prescriptions/workouts/athletes', athleteId), { splits, athleteId }, { merge: true }),
          { operationName: `saveWorkoutSplits-${athleteId}`, maxRetries: 2 }
        );
        this.invalidateBackendPlansCache(athleteId);
        return true;
      } catch (err) {
        console.warn(`Error saving workouts for athlete ${athleteId} to Firestore:`, err);
      }
    }

    return this.persistPrescriptionViaBackend(
      'prescription_workout',
      athleteId,
      athleteId,
      'UPDATE',
      { splits, athleteId }
    );
  }

  /**
   * Load prescribers from Firestore with backend fallback
   */
  public async loadPrescribersFromFirestore(): Promise<PrescriberProfile[]> {
    const currentDb = this.getEffectiveDb();
    const currentUser = auth?.currentUser;

    // 1. If user is authenticated in Firebase Auth, query Firestore directly
    if (currentDb && currentUser) {
      try {
        const snap = await getDocs(collection(currentDb, 'prescribers'));
        const list: PrescriberProfile[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.id) {
            list.push(data as PrescriberProfile);
          }
        });
        if (list.length > 0) return list;
      } catch (err) {
        // Silently fall back to backend endpoint
      }
    }

    // 2. Fetch authoritative prescribers from authenticated backend /api/prescribers
    try {
      if (currentUser && typeof window !== 'undefined' && typeof window.fetch === 'function') {
        const token = await currentUser.getIdToken();
        const response = await fetch('/api/prescribers', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (response.ok) {
          const data = await response.json();
          if (data.success && Array.isArray(data.prescribers) && data.prescribers.length > 0) {
            return data.prescribers as PrescriberProfile[];
          }
        }
      }
    } catch {}

    return [];
  }

  /**
   * Direct save of prescriber profile to Firestore
   */
  public async savePrescriberToFirestore(prescriber: PrescriberProfile): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!currentDb || !prescriber?.id) return false;

    const validation = validateFirestorePath('prescribers', prescriber.id);
    if (!validation.isValid) {
      console.warn('Invalid prescriber path:', validation.error);
      return false;
    }

    try {
      await executeWithExponentialBackoff(
        () => setDoc(doc(currentDb, 'prescribers', prescriber.id), prescriber, { merge: true }),
        { operationName: `savePrescriber-${prescriber.id}`, maxRetries: 2 }
      );
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        message: `Perfil do prescritor "${prescriber.name}" sincronizado com Firestore.`
      });
      return true;
    } catch (err) {
      console.warn('Error saving prescriber to Firestore:', err);
      return false;
    }
  }

  /**
   * Direct delete of prescriber profile from Firestore
   */
  public async deletePrescriberFromFirestore(prescriberId: string): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!currentDb || !prescriberId) return false;

    const validation = validateFirestorePath('prescribers', prescriberId);
    if (!validation.isValid) {
      console.warn('Invalid prescriber path for deletion:', validation.error);
      return false;
    }

    try {
      await executeWithExponentialBackoff(
        () => deleteDoc(doc(currentDb, 'prescribers', prescriberId)),
        { operationName: `deletePrescriber-${prescriberId}`, maxRetries: 2 }
      );
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        message: `Prescritor ID "${prescriberId}" excluído do Firestore.`
      });
      return true;
    } catch (err) {
      console.warn('Error deleting prescriber from Firestore:', err);
      return false;
    }
  }

  /**
   * Carrega atletas do Firestore alinhando as consultas estritamente aos vínculos autorizados.
   * Regra: Profissionais sem privilégio administrativo realizam consultas filtradas por vínculos
   * (coachId, nutritionistId, doctorId ou assignedPrescriberIds), evitando consultas amplas desautorizadas.
   */
  public async loadAthletesFromFirestore(options?: {
    uid?: string;
    role?: string;
    isAdmin?: boolean;
    athleteId?: string;
  }): Promise<AthleteProfile[]> {
    const currentDb = this.getEffectiveDb();
    const currentUser = auth?.currentUser;
    const callerUid = options?.uid || currentUser?.uid;
    const isAdmin = Boolean(options?.isAdmin);
    const callerRole = options?.role || 'athlete';

    const normalizeAthleteRecord = (raw: Record<string, any>, fallbackId?: string): AthleteProfile | null => {
      if (!raw) return null;
      const id = raw.id || fallbackId;
      if (!id) return null;
      const clean = { ...raw, id } as Record<string, any>;
      delete clean.password;
      delete clean.accessPassword;
      delete clean.tempPassword;
      if (clean.status === 'SYNCED') {
        clean.status = 'Ativo';
      }
      return clean as AthleteProfile;
    };

    const fetchFromBackendFallback = async (): Promise<AthleteProfile[]> => {
      try {
        if (currentUser && typeof window !== 'undefined' && typeof window.fetch === 'function') {
          const token = await currentUser.getIdToken();
          const response = await fetch('/api/athletes', {
            headers: { Authorization: `Bearer ${token}` }
          });
          if (response.ok) {
            const data = await response.json();
            if (data.success && Array.isArray(data.athletes)) {
              return data.athletes
                .map((a: Record<string, any>) => normalizeAthleteRecord(a))
                .filter((a: AthleteProfile | null): a is AthleteProfile => Boolean(a));
            }
          }
        }
      } catch {
        // Silently ignore backend fallback failure
      }
      return [];
    };

    if (!currentDb) {
      return fetchFromBackendFallback();
    }

    try {
      // 1. Administrador pode consultar a coleção global completa
      if (isAdmin) {
        const snap = await getDocs(collection(currentDb, 'athletes'));
        const list: AthleteProfile[] = [];
        snap.forEach((docSnap) => {
          const normalized = normalizeAthleteRecord(docSnap.data() as Record<string, any>, docSnap.id);
          if (normalized) list.push(normalized);
        });
        if (list.length > 0) return list;
        return fetchFromBackendFallback();
      }

      // 2. Se não houver UID de chamador autenticado, retorna vazio
      if (!callerUid) {
        return [];
      }

      const athletesMap = new Map<string, AthleteProfile>();

      // 3. Atleta comum: consulta apenas seu próprio perfil
      if (callerRole === 'athlete') {
        const targetIds = Array.from(
          new Set([options?.athleteId, callerUid].filter((v): v is string => Boolean(v && v.trim())))
        );
        for (const targetId of targetIds) {
          try {
            const q = query(collection(currentDb, 'athletes'), where('id', '==', targetId));
            const snap = await getDocs(q);
            snap.forEach((docSnap) => {
              const normalized = normalizeAthleteRecord(docSnap.data() as Record<string, any>, docSnap.id);
              if (normalized) athletesMap.set(normalized.id, normalized);
            });
          } catch {
            // Fall through to backend fallback if Firestore rules/query rejects
          }
        }
        if (athletesMap.size > 0) return Array.from(athletesMap.values());
        return fetchFromBackendFallback();
      }

      // 4. Profissionais (Coach, Nutricionista, Médico): Consultas direcionadas por campos relacionais
      const queries = [];

      if (callerRole === 'coach') {
        queries.push(query(collection(currentDb, 'athletes'), where('coachId', '==', callerUid)));
      } else if (callerRole === 'nutritionist') {
        queries.push(query(collection(currentDb, 'athletes'), where('nutritionistId', '==', callerUid)));
      } else if (callerRole === 'doctor') {
        queries.push(query(collection(currentDb, 'athletes'), where('doctorId', '==', callerUid)));
      }

      // Consulta complementar por vínculos atribuídos na lista assignedPrescriberIds
      queries.push(
        query(collection(currentDb, 'athletes'), where('assignedPrescriberIds', 'array-contains', callerUid))
      );

      for (const q of queries) {
        try {
          const snap = await getDocs(q);
          snap.forEach((docSnap) => {
            const normalized = normalizeAthleteRecord(docSnap.data() as Record<string, any>, docSnap.id);
            if (normalized) {
              athletesMap.set(normalized.id, normalized);
            }
          });
        } catch {
          // Ignora erros de consultas individuais que possam não ter índice ou retornar vazio
        }
      }

      if (athletesMap.size > 0) return Array.from(athletesMap.values());
      return fetchFromBackendFallback();
    } catch (err) {
      console.warn('Could not load athletes from Firestore with authorized link queries:', err);
      return fetchFromBackendFallback();
    }
  }

  /**
   * Initialize and synchronize all prescribers and athletes with Firestore
   */
  public async initializeAndSyncCredentials(
    defaultPrescribers: PrescriberProfile[],
    defaultAthletes: AthleteProfile[],
    authContext?: {
      uid?: string;
      role?: string;
      isAdmin?: boolean;
      athleteId?: string;
    }
  ): Promise<{ prescribers: PrescriberProfile[]; athletes: AthleteProfile[] }> {
    const currentDb = this.getEffectiveDb();
    if (!currentDb) {
      return { prescribers: defaultPrescribers, athletes: defaultAthletes };
    }

    try {
      const currentUser = auth?.currentUser;
      const firestorePrescribers = await this.loadPrescribersFromFirestore();
      const firestoreAthletes = currentUser ? await this.loadAthletesFromFirestore(authContext) : [];

      // Read locally stored profiles to avoid overwriting newly created profiles
      let localPrescribers: PrescriberProfile[] = [];
      try {
        const rawLocal = localStorage.getItem('lm_team_prescribers_persistent_v3') || localStorage.getItem('lm_team_prescribers_v2');
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (Array.isArray(parsed)) localPrescribers = parsed;
        }
      } catch {}

      const prescribersMap = new Map<string, PrescriberProfile>();
      for (const p of defaultPrescribers) {
        prescribersMap.set(p.id, p);
      }
      for (const p of localPrescribers) {
        prescribersMap.set(p.id, {
          ...(prescribersMap.get(p.id) || {}),
          ...p
        });
      }
      for (const p of firestorePrescribers) {
        prescribersMap.set(p.id, {
          ...(prescribersMap.get(p.id) || {}),
          ...p
        });
      }

      const isProd = typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.PROD);

      // Only attempt remote seeding in non-production development environments
      if (!isProd && currentUser && currentDb) {
        for (const p of prescribersMap.values()) {
          const existsInFirestore = firestorePrescribers.some((fp) => fp.id === p.id);
          if (!existsInFirestore) {
            try {
              const validation = validateFirestorePath('prescribers', p.id);
              if (validation.isValid) {
                await setDoc(doc(currentDb, 'prescribers', p.id), p, { merge: true });
              }
            } catch {
              // Silently ignore seed write permission issues
            }
          }
        }
      }

      let localAthletes: AthleteProfile[] = [];
      try {
        const rawLocal =
          localStorage.getItem('lm_team_athletes_v3') ||
          localStorage.getItem('lm_team_athletes_v2');
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (Array.isArray(parsed)) localAthletes = parsed;
        }
      } catch {}

      const athletesMap = new Map<string, AthleteProfile>();
      if (!isProd) {
        for (const a of defaultAthletes) {
          athletesMap.set(a.id, a);
        }
      }
      for (const a of localAthletes) {
        athletesMap.set(a.id, {
          ...(athletesMap.get(a.id) || {}),
          ...a
        });
      }
      for (const a of firestoreAthletes) {
        athletesMap.set(a.id, {
          ...(athletesMap.get(a.id) || {}),
          ...a
        });
      }

      // Only attempt remote seeding in non-production development environments
      if (!isProd && currentUser && currentDb) {
        for (const a of athletesMap.values()) {
          const existsInFirestore = firestoreAthletes.some((fa) => fa.id === a.id);
          if (!existsInFirestore) {
            try {
              const validation = validateFirestorePath('athletes', a.id);
              if (validation.isValid) {
                await setDoc(doc(currentDb, 'athletes', a.id), a, { merge: true });
              }
            } catch {
              // Silently ignore seed write permission issues
            }
          }
        }
      }

      const mergedPrescribers = Array.from(prescribersMap.values());
      try {
        localStorage.setItem('lm_team_prescribers_persistent_v3', JSON.stringify(mergedPrescribers));
      } catch {}

      return {
        prescribers: mergedPrescribers,
        athletes: Array.from(athletesMap.values())
      };
    } catch (err) {
      console.warn('Error during profiles synchronization:', err);
      return { prescribers: defaultPrescribers, athletes: defaultAthletes };
    }
  }

  /**
   * Load exercises from Firestore library with authenticated backend fallback
   */
  public async loadExercisesFromFirestore(): Promise<LibraryExercise[]> {
    const currentDb = this.getEffectiveDb();
    const currentUser = auth?.currentUser;

    if (currentDb && currentUser) {
      try {
        const snap = await getDocs(collection(currentDb, 'exercises'));
        const exercises: LibraryExercise[] = [];
        snap.forEach((d) => {
          exercises.push(d.data() as LibraryExercise);
        });
        if (exercises.length > 0) return exercises;
      } catch {
        // Silently fall through
      }
    }

    try {
      if (currentUser && typeof window !== 'undefined' && typeof window.fetch === 'function') {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/exercises', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.exercises) && data.exercises.length > 0) {
            return data.exercises as LibraryExercise[];
          }
        }
      }
    } catch {}

    return [];
  }

  /**
   * Save or update an exercise in the Firestore library
   */
  public async saveExerciseToFirestore(exercise: LibraryExercise): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!currentDb || !exercise.id) return false;

    const validation = validateFirestorePath('exercises', exercise.id);
    if (!validation.isValid) {
      console.warn('Invalid exercise path:', validation.error);
      return false;
    }

    try {
      await executeWithExponentialBackoff(
        () => setDoc(doc(currentDb, 'exercises', exercise.id), exercise, { merge: true }),
        { operationName: `saveExercise-${exercise.id}`, maxRetries: 2 }
      );
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        message: `Exercício "${exercise.name}" salvo no Banco de Exercícios do Firestore.`
      });
      return true;
    } catch (err) {
      console.warn('Error saving exercise to Firestore:', err);
      return false;
    }
  }

  /**
   * Delete an exercise from the Firestore library
   */
  public async deleteExerciseFromFirestore(exerciseId: string): Promise<boolean> {
    const currentDb = this.getEffectiveDb();
    if (!currentDb || !exerciseId) return false;

    const validation = validateFirestorePath('exercises', exerciseId);
    if (!validation.isValid) {
      console.warn('Invalid exercise path:', validation.error);
      return false;
    }

    try {
      await executeWithExponentialBackoff(
        () => deleteDoc(doc(currentDb, 'exercises', exerciseId)),
        { operationName: `deleteExercise-${exerciseId}`, maxRetries: 2 }
      );
      this.notify({
        id: `log_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pt-BR'),
        type: 'SYNC_SUCCESS',
        message: `Exercício ID "${exerciseId}" removido do Banco de Exercícios do Firestore.`
      });
      return true;
    } catch (err) {
      console.warn('Error deleting exercise from Firestore:', err);
      return false;
    }
  }

  /**
   * Initialize and synchronize the Exercise Bank on startup
   */
  public async initializeAndSyncExercises(
    defaultExercises: LibraryExercise[]
  ): Promise<LibraryExercise[]> {
    const currentDb = this.getEffectiveDb();
    const currentUser = auth?.currentUser;
    const isProd = typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.PROD);

    try {
      const firestoreExercises = await this.loadExercisesFromFirestore();
      const exercisesMap = new Map<string, LibraryExercise>();

      for (const ex of defaultExercises) {
        exercisesMap.set(ex.id, ex);
      }

      for (const ex of firestoreExercises) {
        exercisesMap.set(ex.id, {
          ...(exercisesMap.get(ex.id) || {}),
          ...ex
        });
      }

      // Only attempt remote seeding in non-production environments
      if (!isProd && currentUser && currentDb) {
        for (const ex of exercisesMap.values()) {
          const existsInFirestore = firestoreExercises.some((fe) => fe.id === ex.id);
          if (!existsInFirestore) {
            try {
              const validation = validateFirestorePath('exercises', ex.id);
              if (validation.isValid) {
                await setDoc(doc(currentDb, 'exercises', ex.id), ex, { merge: true });
              }
            } catch {
              // Silently ignore seed write permission issues
            }
          }
        }
      }

      return Array.from(exercisesMap.values());
    } catch (err) {
      console.warn('Error during exercise library synchronization:', err);
      return defaultExercises;
    }
  }

  /**
   * Get current queue copy
   */
  public getQueue(): PendingSyncItem[] {
    return [...this.queue];
  }

  /**
   * Clear the pending queue manually
   */
  public clearQueue() {
    this.cancelAutomaticRetry();
    this.queue = [];
    this.notify({
      id: `log_${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('pt-BR'),
      type: 'SYNC_START',
      message: 'Fila de sincronização limpa manualmente.'
    });
  }

  /**
   * Utility for testing: set entire queue
   */
  public setQueueForTesting(queue: PendingSyncItem[]) {
    this.queue = [...queue];
    this.persistState();
    this.notify();
  }
}

// Export singleton instance
export const syncService = new SyncService();
