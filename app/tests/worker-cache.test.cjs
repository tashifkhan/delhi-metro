const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createTestHarness } = require('wrangler');

/**
 * The API decides how long an answer may be kept, because only it knows how old
 * the fare or status inside already is. These run the Worker in workerd, in
 * front of a stand-in API, to check that it doesn't get a say.
 */
const config = JSON.parse(fs.readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'ncr-metro-cache-'));
const ETAG = '"abc"';

let answer = {};
let received = {};
const api = http.createServer((request, response) => {
  received = request.headers;
  if (request.headers['if-none-match'] === ETAG) {
    response.writeHead(304, { etag: ETAG, 'cache-control': 'public, max-age=300' });
    response.end();
    return;
  }
  response.writeHead(answer.status ?? 200, { 'content-type': 'application/json', ...answer.headers });
  response.end('[]');
});

let server;

before(async () => {
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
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

test("the API's Cache-Control reaches the browser unchanged", async () => {
  for (const header of [
    'no-store',
    'public, max-age=0',
    // Vercel's default, which every answer has until the API sets its own.
    'public, max-age=0, must-revalidate',
    'public, max-age=86400',
  ]) {
    answer = { headers: { 'cache-control': header } };
    const response = await server.fetch('/api/v1/dmrc/lines');
    assert.equal(response.headers.get('cache-control'), header);
  }
});

test('an answer without Cache-Control is not given one', async () => {
  answer = {};
  const response = await server.fetch('/api/v1/ncrtc/parking');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), null);
});

test('a browser that already has the answer gets a 304', async () => {
  const response = await server.fetch('/api/v1/export', { headers: { 'if-none-match': ETAG } });
  assert.equal(response.status, 304);
  assert.equal(response.headers.get('etag'), ETAG);
  assert.equal(await response.text(), '');
});

test('the other conditional headers reach the API', async () => {
  answer = {};
  const sent = { 'if-modified-since': 'Sat, 26 Dec 2026 00:00:00 GMT', 'if-range': ETAG, range: 'bytes=0-1' };
  await server.fetch('/api/v1/export', { headers: sent });
  for (const [name, value] of Object.entries(sent)) assert.equal(received[name], value);
});

test('a layout stream is still never cached', async () => {
  answer = { headers: { 'content-type': 'text/event-stream', 'cache-control': 'public, max-age=60' } };
  const response = await server.fetch('/api/v1/nmrc/maps/layout?stream=true');
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-transform');
});
