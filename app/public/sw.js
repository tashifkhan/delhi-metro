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

/**
 * The hashed files a page names: its scripts, and fonts it preloads. Without
 * them a stored page opens to nothing, or with its icons missing.
 */
function bundleFiles(html) {
  return Array.from(html.matchAll(/(?:src|href)="(\/(?:_expo\/static|assets)\/[^"]+)"/g), (match) => match[1]);
}

/**
 * Whether a response is the file its path names. A missing file used to be
 * answered with the front page and a 200, and earlier versions of this worker
 * stored that as the script.
 */
function isRealFile(path, response) {
  const type = response.headers.get('content-type') || '';
  return response.ok && (path.endsWith('.js') ? /javascript/i.test(type) : !/text\/html/i.test(type));
}

/** The stored copy of a file. One that turns out to be something else is dropped. */
async function storedFile(cache, path) {
  const response = await cache.match(path);
  if (!response || isRealFile(path, response)) return response;
  await cache.delete(path);
  return undefined;
}

async function downloadFile(cache, path) {
  const response = await fetch(path);
  if (!isRealFile(path, response)) throw new Error(`${path} is not the file it should be`);
  await cache.put(path, response);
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
  const stored = await Promise.all(files.map((file) => storedFile(cache, file)));
  const missing = files.filter((_, index) => !stored[index]);
  if (missing.length > 0 && !download) return;
  await Promise.all(missing.map((file) => downloadFile(cache, file)));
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
  const path = new URL(request.url).pathname;
  const cache = await caches.open(CACHE);
  const cached = await storedFile(cache, request.url);
  if (cached) return cached;

  const response = await fetch(request);
  if (isRealFile(path, response)) {
    const copy = response.clone();
    const store = async () => {
      await cache.put(request, copy);
      await afterStoring();
    };
    event.waitUntil(store().catch(() => {}));
  }
  return response;
}

/** Whether the scripts a stored page loads are stored too. */
async function canStart(cache, page) {
  const scripts = bundleFiles(await page.clone().text()).filter((file) => file.endsWith('.js'));
  const stored = await Promise.all(scripts.map((file) => storedFile(cache, file)));
  return stored.every(Boolean);
}

/**
 * The stored page to show without a connection: the shell, then this address,
 * then any other page, since they all run the same app. Earlier versions stored
 * pages without waiting for their bundle, so one that can't start is passed
 * over while there is one that can.
 */
async function offlinePage(request) {
  const cache = await caches.open(CACHE);
  const pages = (await cache.keys()).filter(({ url }) => !isImmutable(new URL(url)) && !isStaticAsset(new URL(url)));
  for (const key of [SHELL, request, ...pages]) {
    const page = await cache.match(key);
    if (page && (await canStart(cache, page))) return page;
  }
  return (await cache.match(SHELL)) || cache.match(request);
}

/** Pages come from the network and are not stored. The shell stands in offline. */
async function openPage(event) {
  try {
    const response = await fetch(event.request);
    if (response.ok) event.waitUntil(refreshShell().catch(() => {}));
    return response;
  } catch (error) {
    const stored = await offlinePage(event.request);
    if (stored) return stored;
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

  // Any of these can be the last file a new shell was waiting for.
  if (isImmutable(url) || isStaticAsset(url)) {
    event.respondWith(cacheFirst(event, refreshShell));
    return;
  }

  // Every other path is a client-side route.
  if (request.mode === 'navigate') {
    event.respondWith(openPage(event));
  }
});
