/**
 * Minimal Firebase client retained ONLY for optional Google Sign-In &
 * Firebase Cloud Messaging (FCM) push notifications.
 *
 * All database storage, queries, summaries, indicator weights, and real-time
 * listeners have been migrated to Supabase (`src/services/supabaseClient.ts` &
 * `src/services/supabaseSync.ts`).
 */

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
import firebaseConfig from '../../firebase-applet-config.json';

export const firebaseApp: FirebaseApp = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let persistencePromise: Promise<void> | null = null;
export function ensureAuthLocalPersistence(): Promise<void> {
  if (!persistencePromise) {
    persistencePromise = setPersistence(auth, browserLocalPersistence).catch((err) => {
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

let redirectResultPromise: Promise<User | null> | null = null;
export function resolveFirebaseRedirectResult(): Promise<User | null> {
  if (!redirectResultPromise) {
    redirectResultPromise = ensureAuthLocalPersistence()
      .then(() => getRedirectResult(auth))
      .then((result) => (result?.user ? result.user : null))
      .catch((err) => {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code && code !== 'auth/no-current-user') {
          console.warn(
            '[Firebase Auth] getRedirectResult warning:',
            code,
            err instanceof Error ? err.message : err
          );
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
    const shouldFallbackToRedirect =
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported' ||
      code === 'auth/cancelled-popup-request';

    if (shouldFallbackToRedirect) {
      await setPersistence(auth, browserLocalPersistence).catch(() => {});
      await signInWithRedirect(auth, googleProvider);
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
