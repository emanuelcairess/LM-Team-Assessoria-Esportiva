import { initializeApp, getApps, getApp, FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  ConfirmationResult,
  signOut,
  onAuthStateChanged,
  User
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore
} from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import legacyAppletConfig from '../../firebase-applet-config.json';

type EnvRecord = Record<string, string | boolean | undefined>;
const metaEnv: EnvRecord =
  typeof import.meta !== 'undefined' && (import.meta as any).env
    ? ((import.meta as any).env as EnvRecord)
    : {};

const envString = (key: string): string | undefined => {
  const val = metaEnv[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
};

const hasEnvConfig = Boolean(envString('VITE_FIREBASE_API_KEY') && envString('VITE_FIREBASE_PROJECT_ID'));

// Prefer production environment variables (VITE_FIREBASE_*); fall back to legacy applet config only when unset
const firebaseConfig: FirebaseOptions & { firestoreDatabaseId?: string } = hasEnvConfig
  ? {
      apiKey: envString('VITE_FIREBASE_API_KEY'),
      authDomain: envString('VITE_FIREBASE_AUTH_DOMAIN'),
      projectId: envString('VITE_FIREBASE_PROJECT_ID'),
      storageBucket: envString('VITE_FIREBASE_STORAGE_BUCKET'),
      messagingSenderId: envString('VITE_FIREBASE_MESSAGING_SENDER_ID'),
      appId: envString('VITE_FIREBASE_APP_ID'),
      measurementId: envString('VITE_FIREBASE_MEASUREMENT_ID') || undefined,
      firestoreDatabaseId: envString('VITE_FIREBASE_DATABASE_ID') || '(default)'
    }
  : {
      apiKey: legacyAppletConfig.apiKey,
      authDomain: legacyAppletConfig.authDomain,
      projectId: legacyAppletConfig.projectId,
      storageBucket: legacyAppletConfig.storageBucket,
      messagingSenderId: legacyAppletConfig.messagingSenderId,
      appId: legacyAppletConfig.appId,
      measurementId: legacyAppletConfig.measurementId || undefined,
      firestoreDatabaseId: envString('VITE_FIREBASE_DATABASE_ID') || legacyAppletConfig.firestoreDatabaseId
    };

export const firebaseProjectConfig = {
  projectId: firebaseConfig.projectId || '',
  authDomain: firebaseConfig.authDomain || '',
  storageBucket: firebaseConfig.storageBucket || '',
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
  usesEnvironmentConfig: hasEnvConfig
};

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firebase App Check when reCAPTCHA Enterprise site key is configured
const appCheckSiteKey =
  envString('VITE_RECAPTCHA_SITE_KEY') ||
  envString('VITE_FIREBASE_APP_CHECK_SITE_KEY') ||
  (typeof legacyAppletConfig.recaptchaSiteKey === 'string' && legacyAppletConfig.recaptchaSiteKey.trim()
    ? legacyAppletConfig.recaptchaSiteKey.trim()
    : undefined);

if (typeof window !== 'undefined' && appCheckSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true
    });
  } catch (err) {
    console.warn('[AppCheck] Initialization skipped:', err);
  }
}

// Initialize Auth
export const auth = getAuth(app);

// Initialize Firestore with native IndexedDB offline persistence in browsers
function createFirestoreInstance(): Firestore {
  const databaseId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
      ? firebaseConfig.firestoreDatabaseId
      : undefined;

  const isBrowser = typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
  if (isBrowser) {
    try {
      return databaseId
        ? initializeFirestore(
            app,
            { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
            databaseId
          )
        : initializeFirestore(app, {
            localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
          });
    } catch {
      // Already initialized or browser blocks IndexedDB (e.g. private browsing)
    }
  }

  return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
}

export const db: Firestore = createFirestoreInstance();

// Initialize Cloud Storage for athlete photos & avatars
export const storage: FirebaseStorage | null = (() => {
  try {
    return firebaseConfig.storageBucket ? getStorage(app) : null;
  } catch {
    return null;
  }
})();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

export {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  signOut,
  onAuthStateChanged
};

export type { ConfirmationResult, User };
export default app;
