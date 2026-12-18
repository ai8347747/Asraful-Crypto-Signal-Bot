import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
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

// CRITICAL: Explicit firestoreDatabaseId binding for Enterprise Firestore database
export const db: Firestore = getFirestore(
  firebaseApp,
  firebaseConfig.firestoreDatabaseId
);

export const auth: Auth = getAuth(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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
    `[Firestore Error] (${errCode}) ${operationType} on ${path || 'unknown'} [project=${firebaseConfig.projectId}, db=${firebaseConfig.firestoreDatabaseId}]:`,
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
        `[Firestore Connection Check] Client is offline for project=${firebaseConfig.projectId}, db=${firebaseConfig.firestoreDatabaseId}.`
      );
    }
  }
}
void testConnection();

export async function signInWithGoogleForSync(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (state: { authReady: boolean; user: User | null }) => void
): () => void {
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

