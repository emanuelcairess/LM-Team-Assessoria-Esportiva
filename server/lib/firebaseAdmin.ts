import path from 'path';
import fs from 'fs';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export const IS_PROD = process.env.NODE_ENV === 'production';
export const IS_TEST = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

function loadFallbackAppletConfig(): Record<string, any> {
  if (IS_PROD && process.env.GOOGLE_CLOUD_PROJECT) {
    return {};
  }
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch (e) {
    console.warn('[CONFIG] Could not read firebase-applet-config.json:', e);
  }
  return {};
}

const fallbackConfig = loadFallbackAppletConfig();
export const FIREBASE_PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT || fallbackConfig.projectId || '';
export const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || fallbackConfig.firestoreDatabaseId || '(default)';
export const FIREBASE_API_KEY =
  process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || fallbackConfig.apiKey || '';
export const MASTER_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'emanuelcairess@gmail.com').toLowerCase().trim();

let _adminDb: any = null;
let _adminAuth: any = null;

function ensureFirebaseInitialized() {
  if (!getApps().length) {
    initializeApp(FIREBASE_PROJECT_ID ? { projectId: FIREBASE_PROJECT_ID } : undefined);
  }
}

export const adminDb = new Proxy({} as any, {
  get(_target, prop) {
    if (!_adminDb) {
      ensureFirebaseInitialized();
      _adminDb =
        FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)'
          ? getFirestore(FIRESTORE_DATABASE_ID)
          : getFirestore();
    }
    const val = (_adminDb as any)[prop];
    return typeof val === 'function' ? val.bind(_adminDb) : val;
  }
});

export const adminAuth = new Proxy({} as any, {
  get(_target, prop) {
    if (!_adminAuth) {
      ensureFirebaseInitialized();
      _adminAuth = getAuth();
    }
    const val = (_adminAuth as any)[prop];
    return typeof val === 'function' ? val.bind(_adminAuth) : val;
  }
});

// ============================================================================
// ISOLATED DEMO STORE (ONLY FOR AUTOMATED TESTS / OPT-IN NON-PROD DEMO)
// Never active when NODE_ENV === 'production'.
// ============================================================================
export const demoStore = {
  athletes: new Map<string, any>([
    [
      'ath-01',
      {
        id: 'ath-01',
        name: 'Emanuel Caires',
        email: 'emanuelcairess@gmail.com',
        phone: '(61) 98341-4090',
        category: 'Avançado / Classic Physique',
        status: 'Ativo'
      }
    ]
  ]),
  prescribers: new Map<string, any>([
    [
      'presc-master-01',
      {
        id: 'presc-master-01',
        name: 'Dr. Lucas Mendes',
        roleType: 'Head Coach',
        phone: '(11) 99887-1122',
        email: 'lucas.mendes@lmteam.com.br',
        isMaster: true,
        isAdmin: false,
        status: 'Ativo'
      }
    ]
  ])
};

export async function callIdentityToolkit(endpoint: string, payload: Record<string, any>): Promise<any> {
  if (!FIREBASE_API_KEY) {
    throw new Error('FIREBASE_API_KEY_MISSING');
  }
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/${endpoint}?key=${FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || `IdentityToolkit error ${response.status}`);
  }
  return data;
}
