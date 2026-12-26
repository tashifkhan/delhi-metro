const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const manifest = JSON.parse(fs.readFileSync('public/manifest.webmanifest', 'utf8'));
const html = fs.readFileSync('public/index.html', 'utf8');
const hook = fs.readFileSync('src/hooks/usePwaInstall.ts', 'utf8');

test('manifest carries what a browser needs before it will offer an install', () => {
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.name && manifest.short_name);

  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(sizes.includes('192x192'), 'needs a 192px icon');
  assert.ok(sizes.includes('512x512'), 'needs a 512px icon');
  assert.ok(
    manifest.icons.some((icon) => icon.purpose === 'maskable'),
    'needs a maskable icon, or Android shrinks the one it has onto a blob',
  );
});

test('every icon the manifest names is actually shipped', () => {
  const referenced = [
    ...manifest.icons.map((icon) => icon.src),
    ...manifest.shortcuts.flatMap((shortcut) => shortcut.icons.map((icon) => icon.src)),
  ];
  for (const src of new Set(referenced)) {
    assert.ok(fs.existsSync(path.join('public', src)), `${src} is missing from public/`);
  }
});

test('shortcuts point at routes the navigator actually has', () => {
  const linking = fs.readFileSync('src/navigation/linking.ts', 'utf8');
  for (const shortcut of manifest.shortcuts) {
    const segment = shortcut.url.replace(/^\//, '');
    assert.ok(linking.includes(`'${segment}'`), `no route for ${shortcut.url}`);
  }
});

test('the html template still lets Expo fill it in and the app mount', () => {
  // The exporter substitutes these two and appends the bundle script. Losing
  // the root element would ship a page that renders nothing at all.
  assert.ok(html.includes('%WEB_TITLE%'));
  assert.ok(html.includes('%LANG_ISO_CODE%'));
  assert.ok(html.includes('id="root"'));
});

test('the html paints a dark canvas before the bundle loads', () => {
  // iOS Safari/Chrome show a white home-indicator strip unless the document
  // canvas and color-scheme follow the theme on first paint.
  assert.ok(html.includes('name="color-scheme"'));
  assert.match(html, /prefers-color-scheme:\s*dark/);
  assert.ok(html.includes("localStorage.getItem('dmrc:appSettings')"));
  assert.ok(html.includes("id = 'app-browser-chrome'"));
});

function runCanvasBoot({ osDark, stored }) {
  const match = html.match(
    /\(function \(\) \{\s*\/\/ Paint the canvas[\s\S]*?\}\)\(\);/,
  );
  assert.ok(match, 'the canvas boot script is missing');

  const root = { style: {} };
  const created = [];
  vm.runInNewContext(match[0], {
    window: {
      matchMedia: () => ({ matches: osDark }),
    },
    localStorage: {
      getItem: () => (stored ? JSON.stringify(stored) : null),
    },
    document: {
      documentElement: root,
      createElement: (tag) => {
        const el = { id: '', textContent: '', tag };
        created.push(el);
        return el;
      },
      head: { appendChild: () => {} },
    },
  });
  return { root, created };
}

test('the canvas boot script follows a stored dark theme on a light OS', () => {
  const { root, created } = runCanvasBoot({
    osDark: false,
    stored: { themeMode: 'dark' },
  });

  assert.equal(root.style.colorScheme, 'dark');
  assert.equal(root.style.backgroundColor, '#000000');
  assert.equal(created[0].id, 'app-browser-chrome');
  assert.match(created[0].textContent, /color-scheme:dark/);
});

test('the canvas boot script follows a stored light theme on a dark OS', () => {
  const { root, created } = runCanvasBoot({
    osDark: true,
    stored: { themeMode: 'light' },
  });

  assert.equal(root.style.colorScheme, 'light');
  assert.equal(root.style.backgroundColor, '#FDFCFF');
  assert.match(created[0].textContent, /color-scheme:light/);
});

test('the html links the manifest and the touch icon it ships', () => {
  assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'));

  const appleIcon = html.match(/rel="apple-touch-icon" href="([^"]+)"/);
  assert.ok(appleIcon, 'no apple-touch-icon link');
  assert.ok(fs.existsSync(path.join('public', appleIcon[1])));
});

test('the install prompt is stashed under the key the hook reads back', () => {
  const stashed = html.match(/window\.(__\w+)\s*=\s*event/);
  assert.ok(stashed, 'the beforeinstallprompt event is never stashed');
  assert.ok(hook.includes(`'${stashed[1]}'`), `usePwaInstall does not read ${stashed[1]}`);

  const notified = html.match(/new Event\('([\w-]+)'\)/);
  assert.ok(notified, 'nothing tells the app a prompt arrived');
  assert.ok(hook.includes(`'${notified[1]}'`), `usePwaInstall does not listen for ${notified[1]}`);

  // Without this, the browser shows its own install bar next to the app's.
  assert.ok(html.includes('event.preventDefault()'));
});

test('the worker is registered off the Metro dev ports only', () => {
  assert.ok(html.includes("navigator.serviceWorker.register('/sw.js')"));
  assert.ok(html.includes("'8081'"), 'the Metro dev port is not excluded');
});

function loadWorker() {
  const handlers = {};
  const origin = 'https://ncr-metro.tashif.codes';
  const stored = new Map();

  const cache = {
    match: async (request) => stored.get(request.url ?? request) ?? undefined,
    put: async (request, response) => stored.set(request.url ?? request, response),
    add: async () => {},
  };
  const caches = {
    open: async () => cache,
    match: async (request) => cache.match(request),
    keys: async () => [],
    delete: async () => true,
  };

  const context = {
    self: {
      addEventListener: (type, handler) => handlers[type] = handler,
      location: { origin },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches,
    fetch: async () => ({ ok: true, headers: new Headers(), clone: () => ({ text: async () => '' }), from: 'network' }),
    URL,
    Request: class {
      constructor(url) {
        this.url = url;
      }
    },
  };

  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), context);
  return {
    handlers,
    stored,
    origin,
    /** Returns what the worker answered with, or null if it stood aside. */
    handle(request) {
      let responded = null;
      handlers.fetch({ request, respondWith: (value) => responded = value, waitUntil: () => {} });
      return responded;
    },
  };
}

test('the worker handles fetches, or it is not installable at all', () => {
  const { handlers } = loadWorker();
  for (const type of ['install', 'activate', 'fetch']) {
    assert.equal(typeof handlers[type], 'function', `no ${type} handler`);
  }
});

test('live metro data is never answered from the cache', async () => {
  const worker = loadWorker();

  for (const pathname of ['/api', '/api/v1/dmrc/lines', '/api/v2/journeys/plan']) {
    worker.stored.set(`${worker.origin}${pathname}`, { from: 'cache' });
    const answer = worker.handle({ method: 'GET', mode: 'cors', url: worker.origin + pathname });
    assert.equal(answer, null, `${pathname} was answered by the worker`);
  }
});

test('non-GET requests and other origins are left alone', () => {
  const worker = loadWorker();

  assert.equal(
    worker.handle({ method: 'POST', mode: 'cors', url: `${worker.origin}/api/v1/dmrc/lines` }),
    null,
  );
  assert.equal(
    worker.handle({ method: 'GET', mode: 'navigate', url: 'https://tashif.codes/download/delhi-metro' }),
    null,
  );
});

test('hashed bundles come from the cache, navigations from the network', async () => {
  const worker = loadWorker();
  const bundle = `${worker.origin}/_expo/static/js/web/index-abc123.js`;
  worker.stored.set(bundle, { from: 'cache', ok: true, headers: new Headers({ 'content-type': 'text/javascript' }) });

  const asset = await worker.handle({ method: 'GET', mode: 'no-cors', url: bundle });
  assert.equal(asset.from, 'cache');

  const page = await worker.handle({ method: 'GET', mode: 'navigate', url: `${worker.origin}/map` });
  assert.equal(page.from, 'network');
});

/**
 * A worker over real cache contents. `released` is what an earlier version left
 * behind, by cache name. `online` maps a path to its body, and anything not in
 * it fails the way a dropped connection does.
 */
function workerOver(released, online) {
  const origin = 'https://ncr-metro.tashif.codes';
  const stores = new Map(Object.entries(released).map(([name, files]) => [name, new Map(Object.entries(files))]));
  const pathOf = (request) => new URL(request.url ?? request, origin).pathname;
  const reply = (body) => ({
    ok: true,
    body,
    headers: new Headers({ 'content-type': body.startsWith('<') ? 'text/html' : 'text/javascript; charset=utf-8' }),
    text: async () => body,
    clone: () => reply(body),
  });
  const fetched = [];
  const fetch = async (request) => {
    fetched.push(pathOf(request));
    const body = online[pathOf(request)];
    if (body === undefined) throw new TypeError('Failed to fetch');
    return reply(body);
  };
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const files = stores.get(name);
    return {
      match: async (request) => (files.has(pathOf(request)) ? reply(files.get(pathOf(request))) : undefined),
      put: async (request, response) => void files.set(pathOf(request), await response.text()),
      add: async (request) => void files.set(pathOf(request), await (await fetch(request)).text()),
      delete: async (request) => files.delete(pathOf(request)),
      keys: async () => [...files.keys()].map((path) => ({ url: origin + path })),
    };
  };
  const caches = {
    open,
    match: async (request) => {
      for (const name of stores.keys()) {
        const hit = await (await open(name)).match(request);
        if (hit) return hit;
      }
      return undefined;
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };

  const handlers = {};
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), {
    self: {
      addEventListener: (type, handler) => handlers[type] = handler,
      location: { origin },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches,
    fetch,
    URL,
    Request: class {
      constructor(url) {
        this.url = url;
      }
    },
  });

  async function ask(path, mode) {
    const work = [];
    let answer;
    handlers.fetch({
      request: { method: 'GET', mode, url: origin + path },
      respondWith: (promise) => answer = promise,
      waitUntil: (promise) => work.push(promise),
    });
    const body = await (await answer).text();
    await Promise.all(work);
    return body;
  }

  return {
    async install() {
      for (const type of ['install', 'activate']) {
        const work = [];
        handlers[type]({ waitUntil: (promise) => work.push(promise) });
        await Promise.all(work);
      }
    },
    /** The page a browser gets for an address, once everything it set off has settled. */
    open: (path) => ask(path, 'navigate'),
    loadScript: (path) => ask(path, 'no-cors'),
    downloads: (path) => fetched.filter((each) => each === path).length,
    stored: () => [...stores.values()].flatMap((files) => [...files.keys()]).sort(),
    goOffline: () => Object.keys(online).forEach((path) => delete online[path]),
    /** Whether the page would start, or load to nothing because its script is missing. */
    starts: async (page) => {
      const bundle = await caches.match(page.match(/src="([^"]+)"/)[1]);
      return Boolean(bundle) && !bundle.body.startsWith('<');
    },
  };
}

const BUNDLE = (name) => `/_expo/static/js/web/${name}.js`;
const page = (name) => `<div id="root"></div><script src="${BUNDLE(name)}" defer></script>`;
const RELEASED = { 'ncr-metro-v1': { '/': page('old'), [BUNDLE('old')]: 'old bundle' } };

test('the first visit stores everything the app needs to open offline', async () => {
  const worker = workerOver({}, { '/': page('new'), [BUNDLE('new')]: 'new bundle' });
  await worker.install();
  worker.goOffline();
  const shown = await worker.open('/station/RCK');
  assert.equal(shown, page('new'));
  assert.ok(await worker.starts(shown), 'the shell is stored without its bundle');
});

test('an update stores the new shell with its bundle and keeps the old bundle', async () => {
  const worker = workerOver(RELEASED, { '/': page('new'), [BUNDLE('new')]: 'new bundle' });
  await worker.install();
  worker.goOffline();
  const shown = await worker.open('/');
  assert.equal(shown, page('new'));
  assert.ok(await worker.starts(shown));
  // A page opened before the update may still be on screen and need this.
  assert.ok(await worker.starts(page('old')), 'activating deleted the bundle of a page still open');
});

test('an update that loses signal halfway keeps the old app working', async () => {
  const worker = workerOver(RELEASED, { '/': page('new') });
  await worker.install();
  worker.goOffline();
  const shown = await worker.open('/');
  assert.equal(shown, page('old'));
  assert.ok(await worker.starts(shown));
});

test('a new version that loses signal before its bundle arrives leaves the old one working', async () => {
  const worker = workerOver(RELEASED, { '/': page('new'), '/lines': page('new') });
  for (const path of ['/', '/lines']) assert.equal(await worker.open(path), page('new'));
  worker.goOffline();
  for (const path of ['/', '/lines', '/station/RCK']) {
    const shown = await worker.open(path);
    assert.equal(shown, page('old'), path);
    assert.ok(await worker.starts(shown), `${path} opens to nothing`);
  }
});

test('a deploy that leaves sw.js alone still reaches the stored shell, with one bundle download', async () => {
  const worker = workerOver(RELEASED, { '/': page('new'), '/lines': page('new'), [BUNDLE('new')]: 'new bundle' });
  assert.equal(await worker.open('/lines'), page('new'));
  assert.equal(worker.downloads(BUNDLE('new')), 0, 'the worker fetched the bundle the page is about to ask for');
  await worker.loadScript(BUNDLE('new'));
  await worker.loadScript(BUNDLE('new'));
  assert.equal(worker.downloads(BUNDLE('new')), 1);
  worker.goOffline();
  assert.equal(await worker.open('/'), page('new'));
});

test('a page stored in place of a bundle is replaced, not trusted', async () => {
  // Until now a missing file was answered with the front page and a 200, and
  // the released worker kept that as the script.
  const poisoned = () => ({ 'ncr-metro-v1': { '/': page('new'), [BUNDLE('new')]: page('new') } });
  const online = () => ({ '/': page('new'), [BUNDLE('new')]: 'new bundle' });

  const updated = workerOver(poisoned(), online());
  await updated.install();
  updated.goOffline();
  assert.ok(await updated.starts(await updated.open('/')), 'installing left HTML where the bundle should be');

  const visited = workerOver(poisoned(), online());
  await visited.open('/');
  assert.equal(await visited.loadScript(BUNDLE('new')), 'new bundle');
  visited.goOffline();
  assert.ok(await visited.starts(await visited.open('/')));
});

test('HTML that arrives in place of a bundle is not stored, and neither is the shell that needs it', async () => {
  const worker = workerOver(RELEASED, { '/': page('new'), [BUNDLE('new')]: page('new') });
  await worker.install();
  await worker.open('/');
  await worker.loadScript(BUNDLE('new'));
  assert.deepEqual(worker.stored(), ['/', BUNDLE('old')]);
  worker.goOffline();
  assert.equal(await worker.open('/'), page('old'));
});

test('a font or a second script the shell loads is stored with it', async () => {
  // Icons are a font. Without it an offline page opens with every icon missing.
  const FONT = '/assets/fonts/Ionicons.abc.ttf';
  const shell = page('new').replace('<div', `<link rel="preload" href="${FONT}" as="font"><link rel="preload" href="${BUNDLE('screens')}" as="script"><div`);
  const files = { '/': shell, [BUNDLE('new')]: 'new bundle', [BUNDLE('screens')]: 'more screens' };

  const worker = workerOver({}, { ...files, [FONT]: 'font bytes' });
  await worker.install();
  assert.deepEqual(worker.stored(), ['/', BUNDLE('new'), BUNDLE('screens'), FONT].sort());

  const broken = workerOver(RELEASED, { ...files, [FONT]: page('new') });
  await broken.install();
  assert.ok(!broken.stored().includes(FONT), 'a page was stored as the font');
  broken.goOffline();
  assert.equal(await broken.open('/'), page('old'));
});

test('pages are not stored one by one, and copies from before are the last resort', async () => {
  const worker = workerOver(RELEASED, { '/': page('old'), '/lines': page('old') });
  await worker.open('/lines');
  assert.deepEqual(worker.stored(), ['/', BUNDLE('old')]);

  const only = workerOver({ 'ncr-metro-v1': { '/map': page('old'), [BUNDLE('old')]: 'old bundle' } }, {});
  assert.equal(await only.open('/map'), page('old'));
});

test('a front page the released worker stored without its bundle is passed over', async () => {
  // The released worker stored `/` as soon as it arrived. Signal then dropped,
  // before the new bundle and before this worker could store a shell.
  const left = { '/': page('new'), '/map': page('old'), [BUNDLE('old')]: 'old bundle' };
  const worker = workerOver({ 'ncr-metro-v1': left }, {});
  await worker.install();
  for (const path of ['/', '/map', '/station/RCK']) {
    const shown = await worker.open(path);
    assert.equal(shown, page('old'), path);
    assert.ok(await worker.starts(shown), `${path} opens to nothing`);
  }
});

test('a page that cannot start is still shown when there is nothing better', async () => {
  // Its text is readable, which beats the browser's error page.
  const worker = workerOver({ 'ncr-metro-v1': { '/': page('new') } }, {});
  assert.equal(await worker.open('/map'), page('new'));
});

test('a deploy whose font arrives last still reaches the stored shell', async () => {
  const FONT = '/assets/fonts/Ionicons.new.ttf';
  const shell = page('new').replace('<div', `<link rel="later" href="${FONT}"><div`);
  const online = { '/': shell, [BUNDLE('new')]: 'new bundle', [FONT]: 'font bytes' };
  const worker = workerOver(RELEASED, online);
  await worker.open('/');
  await worker.loadScript(BUNDLE('new'));
  assert.ok(!worker.stored().includes(FONT));
  await worker.loadScript(FONT);
  worker.goOffline();
  assert.equal(await worker.open('/map'), shell);
});
