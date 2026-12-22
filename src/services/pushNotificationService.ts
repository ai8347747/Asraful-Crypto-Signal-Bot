import {
  getMessaging,
  getToken,
  onMessage,
  isSupported,
  type Messaging,
} from 'firebase/messaging';
import { auth, firebaseApp } from './firebaseClient';

const PUSH_ENABLED_STORAGE_KEY = 'asraful_push_enabled_v1';
const PUSH_TOKEN_STORAGE_KEY = 'asraful_push_token_v1';
const PUSH_VAPID_STORAGE_KEY = 'asraful_push_vapid_key_v1';

export const DEFAULT_FIREBASE_VAPID_KEY =
  'BOhk73L3Y9kd9Kw_pVL8-fHzZtc1q2IAAXJwHT3zLp5-u4gMPFYNPWtpQ1Rt_AXi_DkUUIcacBLWIVFxqtpAxlw';

export interface PushNotificationResult {
  success: boolean;
  enabled: boolean;
  token?: string;
  docId?: string;
  message: string;
  needsVapidKey?: boolean;
}

export function getSavedPushPreferences(): {
  enabled: boolean;
  token: string;
  vapidKey: string;
} {
  try {
    const envVapid =
      typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_VAPID_KEY
        ? String(import.meta.env.VITE_FIREBASE_VAPID_KEY).trim()
        : '';
    const savedVapid = (localStorage.getItem(PUSH_VAPID_STORAGE_KEY) || '').trim();
    return {
      enabled: localStorage.getItem(PUSH_ENABLED_STORAGE_KEY) === 'true',
      token: localStorage.getItem(PUSH_TOKEN_STORAGE_KEY) || '',
      vapidKey: savedVapid || envVapid || DEFAULT_FIREBASE_VAPID_KEY,
    };
  } catch {
    return { enabled: false, token: '', vapidKey: DEFAULT_FIREBASE_VAPID_KEY };
  }
}

export function savePushVapidKey(vapidKey: string): void {
  try {
    const clean = vapidKey.trim();
    if (clean) {
      localStorage.setItem(PUSH_VAPID_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(PUSH_VAPID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

function saveLocalPushState(enabled: boolean, token?: string): void {
  try {
    localStorage.setItem(PUSH_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
    if (token) {
      localStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token);
    } else if (!enabled) {
      localStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
}

function detectDevicePlatform(): string {
  if (typeof navigator === 'undefined') return 'Web Push';
  const ua = navigator.userAgent || '';
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true);
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
    ? 'iOS'
    : /Windows/i.test(ua)
    ? 'Windows'
    : /Mac OS/i.test(ua)
    ? 'macOS'
    : 'Web';
  return `${os} ${isStandalone ? 'PWA' : 'Browser'}`.slice(0, 64);
}

async function computeTokenDocId(token: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(token)
    );
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `fcm_${hex.slice(0, 32)}`;
  }
  const safe = token.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return `fcm_${safe}`;
}

async function getSupportedMessaging(): Promise<Messaging | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  const supported = await isSupported().catch(() => false);
  if (!supported) return null;
  return getMessaging(firebaseApp);
}

export async function enableMobilePushNotifications(
  vapidKeyOverride?: string
): Promise<PushNotificationResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      success: false,
      enabled: false,
      message: 'Web Notifications are not supported in this browser.',
    };
  }

  // Request permission immediately within the user click gesture (critical on mobile Web & APK)
  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    saveLocalPushState(false);
    return {
      success: false,
      enabled: false,
      message:
        permission === 'denied'
          ? 'Notification permission was blocked. Please allow notifications in your browser/site settings.'
          : 'Notification permission was dismissed.',
    };
  }

  const messaging = await getSupportedMessaging();
  if (!messaging) {
    return {
      success: false,
      enabled: false,
      message:
        'Firebase Cloud Messaging is unavailable in this browser (on iOS, add this app to your Home Screen first).',
    };
  }

  const currentUser = auth.currentUser;

  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
    await navigator.serviceWorker.ready;
  } catch (err: unknown) {
    return {
      success: false,
      enabled: false,
      message: `Service Worker registration failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const prefs = getSavedPushPreferences();
  const trimmedOverride = (vapidKeyOverride ?? '').trim();
  const effectiveVapidKey =
    trimmedOverride || (prefs.vapidKey || '').trim() || DEFAULT_FIREBASE_VAPID_KEY;
  if (vapidKeyOverride !== undefined) {
    savePushVapidKey(trimmedOverride);
  }

  let fcmToken = '';
  try {
    fcmToken = await getToken(messaging, {
      vapidKey: effectiveVapidKey,
      serviceWorkerRegistration: registration,
    });
  } catch (err: unknown) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      enabled: false,
      needsVapidKey: false,
      message: `Unable to generate FCM token: ${rawMsg}`,
    };
  }

  if (!fcmToken) {
    return {
      success: false,
      enabled: false,
      message: 'FCM returned an empty registration token. Please retry.',
    };
  }

  const docId = await computeTokenDocId(fcmToken);
  const platform = detectDevicePlatform();
  const userAgent = (navigator.userAgent || 'Browser').slice(0, 240);

  try {
    const res = await fetch('/api/push/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: docId,
        token: fcmToken,
        enabled: true,
        platform,
        userAgent,
        ownerId: currentUser?.uid || 'browser',
      }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      return {
        success: false,
        enabled: false,
        message: `Failed to save device push token to Supabase: ${payload?.error || `HTTP ${res.status}`}`,
      };
    }
  } catch (error) {
    return {
      success: false,
      enabled: false,
      message: `Failed to save device push token to Supabase: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  saveLocalPushState(true, fcmToken);
  return {
    success: true,
    enabled: true,
    token: fcmToken,
    docId,
    message: '24/7 Mobile Push Notifications enabled & token saved to Supabase.',
  };
}

export async function disableMobilePushNotifications(): Promise<PushNotificationResult> {
  const prefs = getSavedPushPreferences();
  const token = prefs.token;
  const currentUser = auth.currentUser;

  if (token) {
    const docId = await computeTokenDocId(token);
    try {
      await fetch('/api/push/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: docId,
          token,
          enabled: false,
          platform: detectDevicePlatform(),
          userAgent: (navigator.userAgent || 'Browser').slice(0, 240),
          ownerId: currentUser?.uid || 'browser',
        }),
      });
    } catch {
      // Best-effort disable
    }
  }

  saveLocalPushState(false);
  return {
    success: true,
    enabled: false,
    message: '24/7 Mobile Push Notifications paused for this device.',
  };
}

export async function subscribeForegroundPushMessages(
  onReceive: (payload: { title: string; body: string; symbol?: string }) => void
): Promise<() => void> {
  const messaging = await getSupportedMessaging();
  if (!messaging) return () => {};

  const unsubscribe = onMessage(messaging, (payload) => {
    const title =
      payload.notification?.title ||
      payload.data?.title ||
      'Asraful Crypto Signal Alert';
    const body =
      payload.notification?.body ||
      payload.data?.body ||
      'New +10% ROI signal detected.';
    onReceive({ title, body, symbol: payload.data?.symbol });

    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      document.visibilityState === 'visible'
    ) {
      try {
        new Notification(title, {
          body,
          icon: '/icon-192.png',
          tag: payload.data?.signalId || `fg-${Date.now()}`,
        });
      } catch {
        // Ignore browsers blocking foreground Notification constructor
      }
    }
  });

  return unsubscribe;
}
