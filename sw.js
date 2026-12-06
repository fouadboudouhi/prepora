// Prepora is paused. This worker replaces the app's own: it removes Prepora's offline copy, takes itself away and
// reloads open windows, so an installed app shows the pause page instead of running from its cache. Volumora lives
// on the same domain: only caches with Prepora's prefix are touched. Nothing stored in the browser is deleted.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith('prepora-')) await caches.delete(key);
      await self.registration.unregister();
      for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
    })()
  );
});
