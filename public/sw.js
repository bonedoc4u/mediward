// MediWard Service Worker — development only.
// A production build replaces this file with the Workbox worker built from
// sw.ts (same /sw.js address), which has the same alert-tap handler.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    if (clients.length > 0) return clients[0].focus();
    return self.clients.openWindow('/');
  }));
});
