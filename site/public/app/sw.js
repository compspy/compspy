// CompSpy app service worker: lets the app open offline (last loaded version) and shows push notices.
// Files are fetched from the network first, so a new version is used as soon as it's online.
const CACHE = 'compspy-app-v5';
const SHELL = [
  '/app/', '/app/app.css', '/app/manifest.webmanifest', '/app/vendor/supabase-2.118.0.js',
  '/app/js/main.js', '/app/js/api.js', '/app/js/state.js', '/app/js/dom.js', '/app/js/i18n.js', '/app/js/push.js',
  '/app/js/guide.js', '/app/js/changes.js', '/shared/free-check.js', '/fonts/fonts.css',
  '/app/js/views/auth.js', '/app/js/views/setup.js', '/app/js/views/dashboard.js', '/app/js/views/changes.js',
  '/app/js/views/rivals.js', '/app/js/views/reports.js', '/app/js/views/plans.js', '/app/js/views/settings.js',
  '/app/js/views/connect.js', '/app/js/views/clients.js', '/app/js/views/ai.js', '/app/js/ai-facts.js', '/app/icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Only this site's own app files; never the database, logins or /api.
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (!(url.pathname.startsWith('/app/') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/shared/'))) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('/app/'))),
  );
});

self.addEventListener('push', (e) => {
  let msg = {};
  try { msg = e.data ? e.data.json() : {}; } catch { msg = { title: 'compspy', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(msg.title || 'compspy', {
    body: msg.body || '',
    tag: msg.tag,
    icon: '/app/icons/icon-192.png',
    badge: '/app/icons/badge-96.png',
    data: { url: msg.url || '/app/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '/app/', location.origin);
  if (target.origin !== location.origin) return;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).pathname.startsWith('/app/'));
    if (open) {
      await open.focus();
      return open.navigate(target.href).catch(() => {});
    }
    return self.clients.openWindow(target.href);
  })());
});
