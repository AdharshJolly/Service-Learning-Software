// Retire installed copies of the old workspace without touching pending user data.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await caches.delete('sl-student-workspace-v1');
  await self.registration.unregister();
})()));
