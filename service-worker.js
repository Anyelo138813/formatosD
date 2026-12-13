const CACHE_PREFIXES = ['npi-forms-', 'hub-digital-'];

async function clearOldCaches() {
  const keys = await caches.keys();
  await Promise.all(keys
    .filter((key) => CACHE_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .map((key) => caches.delete(key)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(clearOldCaches().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    clearOldCaches()
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url)))
  );
});
