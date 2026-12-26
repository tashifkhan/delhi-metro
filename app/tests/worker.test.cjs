const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createTestHarness } = require('wrangler');

/**
 * Runs the Worker in workerd from this repository's own `wrangler.jsonc`, so
 * the asset routing in front of it is tested too. A few stand-in files take the
 * place of `dist/`, which only exists after an export.
 */
const config = JSON.parse(fs.readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'ncr-metro-dist-'));
const BUNDLE = '/_expo/static/js/web/index-abc.js';

const SHELL = fs
  .readFileSync('public/index.html', 'utf8')
  .replace('%WEB_TITLE%', 'Delhi NCR Metro')
  .replace('%LANG_ISO_CODE%', 'en')
  .replace('</head>', '<meta name="description" content="the same on every page"></head>')
  .replace('</body>', `<script src="${BUNDLE}" defer></script></body>`);

const api = http.createServer((request, response) => {
  const docs = request.url === '/';
  response.writeHead(200, { 'content-type': docs ? 'text/html' : 'application/json' });
  response.end(docs ? '<a href="/docs">Docs</a>' : JSON.stringify({ path: request.url }));
});

let server;
const get = (pathname, { headers, ...init } = {}) =>
  // What a browser sends when someone opens a link.
  server.fetch(pathname, { redirect: 'manual', headers: { 'sec-fetch-mode': 'navigate', ...headers }, ...init });

before(async () => {
  fs.cpSync('public', dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), SHELL);
  fs.mkdirSync(path.join(dist, path.dirname(BUNDLE)), { recursive: true });
  fs.writeFileSync(path.join(dist, BUNDLE), 'console.log(1)');
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));

  const { $schema, routes, observability, ...rest } = config;
  server = createTestHarness({
    workers: [
      {
        config: {
          ...rest,
          main: path.resolve(config.main),
          assets: { ...config.assets, directory: dist },
          vars: { API_ORIGIN: `http://127.0.0.1:${api.address().port}` },
        },
      },
    ],
  });
  await server.listen();
});

after(async () => {
  await server?.close();
  api.close();
  fs.rmSync(dist, { recursive: true, force: true });
});

test('a page arrives with its own title, description, canonical and text', async () => {
  const response = await get('/station/RCK?stationName=Rajiv+Chowk');
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /<title>Rajiv Chowk metro station, Yellow and Blue Line \| NCR Metro<\/title>/);
  assert.match(html, /<meta name="description" content="Rajiv Chowk is an underground interchange/);
  assert.match(html, /<link rel="canonical" href="https:\/\/ncr-metro\.tashif\.codes\/station\/RCK">/);
  assert.match(html, /<div id="root"><div id="prerender" data-path="\/station\/RCK"><main><h1>Rajiv Chowk<\/h1>/);
  assert.equal(html.match(/<title>/g).length, 1);
  assert.equal(html.match(/name="description"/g).length, 1);
  // Everything the app needs to start is still there.
  assert.ok(html.includes(`<script src="${BUNDLE}" defer>`));
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /serviceWorker\.register\('\/sw\.js'\)/);
});

test('an address that is not a page is a 404 without the app', async () => {
  const response = await get('/nope/xyz');
  const html = await response.text();
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('etag'), null);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /There is no page at this address/);
  assert.doesNotMatch(html, /\/_expo\//);
});

test('an unknown station is a 404 that still starts the app', async () => {
  const response = await get('/station/ZZZZ');
  assert.equal(response.status, 404);
  assert.match(await response.text(), /\/_expo\/static\/js/);
});

test('a lower-case link opens the station and names the upper-case address', async () => {
  const response = await get('/station/rck');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<link rel="canonical" href="https:\/\/ncr-metro\.tashif\.codes\/station\/RCK">/);
});

test('an old station code redirects and keeps the query', async () => {
  const response = await get('/station/SKY?expanded=true');
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('location'), '/station/SKRP?expanded=true');
});

test('a redirect never leaves the site', async () => {
  const { url } = await server.listen();
  for (const path of ['//station/sky', '/station/sky//']) {
    const response = await get(url.origin + path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get('location'), '/station/SKRP', path);
  }
});

test('an address the app cannot read gets a page of its own', async () => {
  for (const path of ['/station/%ZZ', '/%73tation/RCK']) {
    const response = await get(path);
    const html = await response.text();
    assert.equal(response.status, 404, path);
    assert.match(html, /There is no page at this address/, path);
    assert.doesNotMatch(html, /\/_expo\//, path);
  }
});

test('a missing file is not answered with HTML', async () => {
  // The service worker caches what it gets here, and would run a page as a script.
  for (const path of ['/_expo/static/js/web/index-old.js', '/icons/gone.png', '/favicon-32.png']) {
    const response = await get(path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('content-type'), /text\/plain/, path);
  }
});

test('a repeat visit to the same deploy is a 304, and a new deploy is not', async () => {
  const etag = (await get('/lines/LN2')).headers.get('etag');
  assert.match(etag, /^W\/".+"$/);
  const again = await get('/lines/LN2', { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);
  assert.match(again.headers.get('cache-control'), /must-revalidate/);
  assert.equal((await get('/lines/LN2', { headers: { 'if-none-match': 'W/"deploy-0"' } })).status, 200);
});

test('the sitemap is XML', async () => {
  const response = await get('/sitemap.xml');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/xml/);
  assert.match(await response.text(), /<loc>https:\/\/ncr-metro\.tashif\.codes\/station\/RCK<\/loc>/);
});

test('the API and its docs are still proxied, with docs links under /api', async () => {
  assert.deepEqual(await (await get('/api/v1/dmrc/lines')).json(), { path: '/api/v1/dmrc/lines' });
  assert.match(await (await get('/api')).text(), /href="\/api\/docs"/);
});

test('HEAD answers like GET, and other methods are refused', async () => {
  assert.equal((await get('/map', { method: 'HEAD' })).status, 200);
  assert.equal((await get('/nope', { method: 'HEAD' })).status, 404);
  assert.equal((await get('/map', { method: 'POST' })).status, 405);
});

test('files are served as they are, and hashed ones may be kept for a year', async () => {
  const bundle = await get(BUNDLE);
  assert.equal(await bundle.text(), 'console.log(1)');
  assert.equal(bundle.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  // These keep their names between deploys, so a browser has to check again.
  for (const [file, type] of [['/sw.js', /javascript/], ['/manifest.webmanifest', /manifest\+json/], ['/robots.txt', /text\/plain/]]) {
    const response = await get(file);
    assert.equal(response.status, 200, file);
    assert.match(response.headers.get('content-type'), type, file);
    assert.match(response.headers.get('cache-control'), /must-revalidate/, file);
  }
});

test('the front page gets its text too, although it has a file of its own', async () => {
  assert.match(await (await get('/')).text(), /<h1>Delhi NCR Metro<\/h1>/);
});
