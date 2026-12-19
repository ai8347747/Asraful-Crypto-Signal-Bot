import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserSessionPersistence,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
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

export const firebaseApp: FirebaseApp = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig);

// Connect to the (default) Firestore database for asraful-crypto-signal
export const db: Firestore = getFirestore(firebaseApp);

export const auth: Auth = getAuth(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let persistencePromise: Promise<void> | null = null;
export function ensureAuthLocalPersistence(): Promise<void> {
  if (!persistencePromise) {
    persistencePromise = setPersistence(auth, browserLocalPersistence)
      .catch((err) => {
        console.warn(
          '[Firebase Auth] browserLocalPersistence unavailable, falling back to session persistence:',
          err instanceof Error ? err.message : err
        );
        return setPersistence(auth, browserSessionPersistence).catch((sessionErr) => {
          console.warn(
            '[Firebase Auth] browserSessionPersistence unavailable:',
            sessionErr instanceof Error ? sessionErr.message : sessionErr
          );
        });
      });
  }
  return persistencePromise;
}
void ensureAuthLocalPersistence();

export function formatFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): {
  code: string;
  message: string;
  info: FirestoreErrorInfo;
} {
  const errCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || 'unknown')
      : 'unknown';
  const errMsg = error instanceof Error ? error.message : String(error);
  const info: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error(
    `[Firestore Error] (${errCode}) ${operationType} on ${path || 'unknown'} [project=${firebaseConfig.projectId}, db=(default)]:`,
    errMsg,
    info
  );
  return {
    code: errCode,
    message: errMsg,
    info,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const formatted = formatFirestoreError(error, operationType, path);
  throw new Error(JSON.stringify(formatted.info));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error(
        `[Firestore Connection Check] Client is offline for project=${firebaseConfig.projectId}, db=(default).`
      );
    }
  }
}
void testConnection();

let redirectResultPromise: Promise<User | null> | null = null;
export function resolveFirebaseRedirectResult(): Promise<User | null> {
  if (!redirectResultPromise) {
    redirectResultPromise = ensureAuthLocalPersistence()
      .then(() => getRedirectResult(auth))
      .then((result) => {
        if (result?.user) {
          console.log('[Firebase Auth] Redirect sign-in restored for:', result.user.email || result.user.uid);
          return result.user;
        }
        return null;
      })
      .catch((err) => {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code && code !== 'auth/no-current-user') {
          console.warn('[Firebase Auth] getRedirectResult warning:', code, err instanceof Error ? err.message : err);
        }
        return null;
      });
  }
  return redirectResultPromise;
}

export async function signInWithGoogleForSync(): Promise<User> {
  await ensureAuthLocalPersistence();
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    return credential.user;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    // Only fall back to redirect when popups are blocked or unsupported (never on explicit user cancel)
    const shouldFallbackToRedirect =
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported' ||
      code === 'auth/cancelled-popup-request';

    if (shouldFallbackToRedirect) {
      console.warn(`[Firebase Auth] Popup sign-in (${code}) fell back to signInWithRedirect.`);
      await setPersistence(auth, browserLocalPersistence).catch(() => {});
      await signInWithRedirect(auth, googleProvider);
      // Execution navigates away on redirect; keep promise pending briefly
      return new Promise<User>(() => {});
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (state: { authReady: boolean; user: User | null }) => void
): () => void {
  void resolveFirebaseRedirectResult();
  return onAuthStateChanged(
    auth,
    (user) => {
      callback({ authReady: true, user });
    },
    (error) => {
      console.error('[Firebase Auth] onAuthStateChanged error:', error);
      callback({ authReady: true, user: null });
    }
  );
}

export { firebaseConfig };

