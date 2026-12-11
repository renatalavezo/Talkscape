// Maintenance "kill switch". It is never registered by a page: browsers that
// installed the TalkScape app check /sw.js for updates on their own, and this
// one replaces the app's service worker, deletes its cached copy of the app and
// unregisters itself, so the next visit shows the maintenance page instead of
// an old copy of the app. When the real app is deployed again, it installs its
// own service worker as usual.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) await caches.delete(key)
    await self.registration.unregister()
    for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url)
  })())
})
