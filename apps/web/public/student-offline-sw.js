const cacheName = 'sl-student-workspace-v1';
const workspace = '/student-offline.html';
const assets = [workspace, '/student-offline.css', '/student-offline.js'];

async function loadAsset(request, pathname) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(pathname);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(pathname, response.clone()).catch(() => undefined);
      return response;
    }
    return cached ?? response;
  } catch {
    return cached ?? Response.error();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(assets)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('sl-student-workspace-') && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (assets.includes(url.pathname)) {
    event.respondWith(loadAsset(request, url.pathname));
  } else if (request.mode === 'navigate' && /^\/student\/(dashboard|progress|visits)(\/|$)/.test(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(cacheName)).match(workspace)) ?? Response.error()));
  }
});
