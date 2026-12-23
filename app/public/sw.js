/**
 * Service worker for the web build.
 *
 * It has two jobs. A browser will not offer to install a page unless a worker
 * handles its fetches, and the app has to survive a platform where the signal
 * drops the moment the train enters the tunnel.
 *
 * What gets cached follows what each response is worth offline. The shell and
 * the hashed bundles are safe to keep. Live metro data is not, since a stale
 * fare or a stale alert is worse than an error.
 */

// Renaming this deletes every stored bundle on the next update, including the
// one a page still on screen needs. Leave it unless the stored data is bad.
const CACHE = 'ncr-metro-v1';
const SHELL = '/';

/** The hashed files a page loads. Without them a stored page opens to nothing. */
function bundleFiles(html) {
  return Array.from(html.matchAll(/(?:src|href)="(\/_expo\/static\/[^"]+)"/g), (match) => match[1]);
}

/**
 * Bring the stored shell up to date, the files it loads first and the shell
 * last. A shell without its bundle opens to nothing, so until the bundle is
 * here the last working pair stays.
 *
 * Only an install downloads what is missing. After a deploy the page someone
 * opened is already fetching the new bundle, and `cacheFirst` calls this again
 * once that has been stored, so it is never downloaded twice.
 */
async function refreshShell({ download = false } = {}) {
  const response = await fetch(new Request(SHELL, { cache: 'no-cache' }));
  if (!response.ok) return;
  const cache = await caches.open(CACHE);
  const files = bundleFiles(await response.clone().text());
  const stored = await Promise.all(files.map((file) => cache.match(file)));
  const missing = files.filter((_, index) => !stored[index]);
  if (missing.length > 0 && !download) return;
  await Promise.all(missing.map((file) => cache.add(file)));
  await cache.put(SHELL, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    refreshShell({ download: true })
      // Failing here must not fail the install.
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** Content-hashed by the exporter, so a hit is always the right file. */
function isImmutable(url) {
  return url.pathname.startsWith('/_expo/static/');
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.ico' ||
    url.pathname === '/manifest.webmanifest'
  );
}

async function cacheFirst(event, afterStoring = () => {}) {
  const { request } = event;
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    const store = async () => {
      const cache = await caches.open(CACHE);
      await cache.put(request, copy);
      await afterStoring();
    };
    event.waitUntil(store().catch(() => {}));
  }
  return response;
}

/**
 * Pages come from the network and are not stored: they all run the same app, so
 * the shell stands in for any of them offline. Earlier versions did store each
 * page, and one of those copies is still better than an error.
 */
async function openPage(event) {
  try {
    const response = await fetch(event.request);
    if (response.ok) event.waitUntil(refreshShell().catch(() => {}));
    return response;
  } catch (error) {
    const cached = (await caches.match(SHELL)) || (await caches.match(event.request));
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The app keeps its own copy of the catalogs and the journeys it planned,
  // and says so on screen. Caching the responses here as well would hand it
  // a stored payload with a success status, and it would present that as
  // live. These go straight to the network.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (isImmutable(url)) {
    event.respondWith(cacheFirst(event, refreshShell));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(event));
    return;
  }

  // Every other path is a client-side route.
  if (request.mode === 'navigate') {
    event.respondWith(openPage(event));
  }
});
