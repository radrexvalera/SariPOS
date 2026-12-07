/* Service worker for SarapPOS.
 * The build (scripts/vite-plugin-sw.js) fills in the precache list with every
 * built file, and the version with a hash of their contents.
 *
 * - Install: download the whole app into a versioned cache.
 * - Fetch: serve the app from the cache first, so it opens with NO signal.
 *   Supabase (another site) is never touched here: uploads are the app's job.
 * - Face models (/models): cached the first time the time clock loads them.
 * - Update: a new version waits until the app asks it to take over (the user
 *   taps Update), so a reload never happens in the middle of a sale.
 */
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__
const CACHE = `sarappos-${VERSION}`
const MODELS = 'sarappos-models-v1'

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' })))))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sarappos-') && k !== CACHE && k !== MODELS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Every page (/, /receipts, /timeclock, ...) is the same single-page app.
  if (request.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match('/index.html', { ignoreVary: true }).then((cached) => cached || fetch(request))))
    return
  }

  if (url.pathname.startsWith('/models/')) {
    event.respondWith(caches.open(MODELS).then((cache) => cache.match(request, { ignoreVary: true }).then((cached) => cached || fetch(request).then((res) => {
      if (res.ok) cache.put(request, res.clone())
      return res
    }))))
    return
  }

  event.respondWith(caches.open(CACHE).then((cache) => cache.match(request, { ignoreSearch: true, ignoreVary: true }).then((cached) => cached || fetch(request))))
})
