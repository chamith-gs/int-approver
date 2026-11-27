/* Service worker: shows push notifications and opens the right page when one is clicked. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { try { d = { body: e.data.text() }; } catch {} }
  e.waitUntil(self.registration.showNotification(d.title || 'Internal Purchase Order', {
    body: d.body || 'You have an update. Open the app to see it.',
    tag: d.tag || 'po-update',
    data: { url: d.url || '' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '';
  const page = /regulatory/i.test(url) ? 'regulatory.html' : 'int-purchase-order.html';
  const target = new URL(page, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) return open.focus().then(c => (c && c.navigate ? c.navigate(target) : c));
    return self.clients.openWindow(target);
  }));
});
