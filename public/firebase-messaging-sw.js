/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/13.5.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyCtxuT78kXdSw-8Zrq3IVmOwgGz09bE5_8',
  authDomain: 'hybrid-ceiling-tc62s.firebaseapp.com',
  projectId: 'hybrid-ceiling-tc62s',
  storageBucket: 'hybrid-ceiling-tc62s.firebasestorage.app',
  messagingSenderId: '18659474533',
  appId: '1:18659474533:web:9dd1d4778bec705cbfda8c',
});

const messaging = firebase.messaging();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Fires for background data payloads when browser/PWA is closed or screen is locked.
// (When payload.notification is present, Firebase Messaging compat SDK automatically renders it.)
messaging.onBackgroundMessage((payload) => {
  if (payload && payload.notification) {
    return;
  }

  const data = (payload && payload.data) || {};
  const title = data.title || 'Asraful Crypto Signal Alert';
  const body =
    data.body ||
    'New high-probability +10% ROI signal triggered by the 24/7 Cloud Scanner.';

  return self.registration.showNotification(title, {
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    vibrate: [250, 100, 250, 100, 250],
    requireInteraction: true,
    renotify: true,
    tag: data.signalId || `signal-${Date.now()}`,
    data: {
      url: data.url || '/',
      symbol: data.symbol || '',
      signalId: data.signalId || '',
    },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
