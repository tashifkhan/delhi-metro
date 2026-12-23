const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const esbuild = require('esbuild');

/** Bundle a TypeScript entry point and load it, following its imports. */
function load(entry, options = {}) {
  const { outputFiles } = esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    ...options,
  });
  const loaded = new Module(entry);
  loaded._compile(outputFiles[0].text, `${entry}.cjs`);
  return loaded.exports;
}

const { currentAddress, pageAt, headTags, rootHtml, sitemap, ROUTES, HAS_CONTENT } = load('worker/site.ts');
const catalog = JSON.parse(fs.readFileSync('worker/catalog.json', 'utf8'));
const network = JSON.parse(fs.readFileSync('src/data/networkMap.json', 'utf8'));
const ORIGIN = 'https://ncr-metro.tashif.codes';

const sitemapPaths = [...sitemap().matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url.replace(ORIGIN, ''));
const ownPaths = sitemapPaths.filter((path) => !path.startsWith('/api'));
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('every screen in the linking config has a page written for it', () => {
  assert.ok(ROUTES.length > 10);
  for (const { screen } of ROUTES) assert.ok(HAS_CONTENT.has(screen), `no page for ${screen} in worker/site.ts`);
});

test('every kind of address the app opens is a page', () => {
  const values = { stationCode: 'RCK', lineCode: 'LN2', fromCode: 'AIIMS', toCode: 'NM01' };
  for (const { parts } of ROUTES) {
    const path = `/${parts.map((part) => (part.startsWith(':') ? values[part.slice(1)] : part)).join('/')}`;
    assert.equal(pageAt(path).status, 200, path);
    assert.equal(pageAt(`${path}/`).status, 200, `${path}/`);
  }
});

test('the catalogue knows every station and line on the map', () => {
  for (const { code } of network.stations) assert.ok(catalog.stations[code], `run build-catalog.mjs, ${code} is missing`);
  const lines = new Set(catalog.lines.map((line) => line.code));
  for (const { code } of network.lines) assert.ok(lines.has(code.replace(/-AS2$/, '')), `${code} is missing`);
});

test('addresses outside the app are 404s that stay out of search', () => {
  for (const path of ['/nope', '/lines/LN2/extra', '/station', '/journey/AIIMS', '/map/nowhere', '/%E0%A4%A']) {
    const page = pageAt(path);
    assert.equal(page.status, 404, path);
    assert.equal(page.index, false, path);
    assert.equal(page.canonical, null, path);
    assert.equal(page.app, false, path);
  }
});

test('an unknown station is a 404 but still opens the app, which may know it', () => {
  for (const path of ['/station/ZZZZ', '/lines/LN99', '/map/station/ZZZZ', '/journey/AIIMS/ZZZZ']) {
    assert.equal(pageAt(path).status, 404, path);
    assert.equal(pageAt(path).app, true, path);
  }
});

test('object property names are not stations', () => {
  for (const code of ['constructor', '__proto__', 'toString']) assert.equal(pageAt(`/station/${code}`).status, 404);
});

test('one station has one canonical address, whichever tab opened it', () => {
  for (const path of ['/station/SKRP', '/map/station/SKRP', '/lines/station/SKRP', '/saved/station/SKRP']) {
    assert.equal(pageAt(path).canonical, `${ORIGIN}/station/SKRP`, path);
  }
  assert.equal(pageAt('/saved/journey/AIIMS/RCK').canonical, `${ORIGIN}/journey/AIIMS/RCK`);
  assert.equal(pageAt('/').canonical, `${ORIGIN}/`);
});

test('a link with an old station code moves to the current one', () => {
  assert.equal(currentAddress('/station/SKY'), '/station/SKRP');
  assert.equal(currentAddress('/lines/station/JRMJ/'), '/lines/station/JRMR');
  for (const path of ['/station/SKRP', '/station/ZZZZ', '/lines/SKY', '/', '/nope']) assert.equal(currentAddress(path), null, path);
});

test('the sitemap lists indexable pages only, each at its canonical address', () => {
  assert.equal(new Set(sitemapPaths).size, sitemapPaths.length);
  assert.ok(sitemapPaths.includes('/api'));
  for (const path of ownPaths) {
    const page = pageAt(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.index, true, path);
    assert.equal(page.canonical, ORIGIN + path);
  }
  const stations = ownPaths.filter((path) => path.startsWith('/station/'));
  assert.equal(stations.length, Object.keys(catalog.stations).length);
});

test('titles, descriptions and text differ on every indexed page', () => {
  for (const field of ['title', 'description', 'body']) {
    const seen = new Map();
    for (const path of ownPaths) {
      const value = pageAt(path)[field];
      assert.ok(value, `${path} has no ${field}`);
      assert.ok(!seen.has(value), `${path} and ${seen.get(value)} share a ${field}: ${value}`);
      seen.set(value, path);
    }
  }
});

test('personal pages and trips are kept out of search', () => {
  for (const path of ['/saved', '/settings', '/settings/offline', '/settings/appearance', '/journey/AIIMS/RCK']) {
    assert.equal(pageAt(path).index, false, path);
    assert.match(headTags(pageAt(path)), /<meta name="robots" content="noindex">/);
  }
  assert.doesNotMatch(headTags(pageAt('/station/RCK')), /noindex/);
});

test('a station page states the facts in the catalogue', () => {
  const page = pageAt('/station/RCK');
  const body = text(page.body);
  assert.equal(page.title, 'Rajiv Chowk metro station, Yellow and Blue Line | NCR Metro');
  assert.match(body, /Rajiv Chowk is an underground interchange on the Delhi Metro Yellow and Blue Line/);
  const { opens, closes, gates } = catalog.stations.RCK;
  assert.ok(body.includes(`Opens ${opens}, closes ${closes}`));
  for (const [gate] of gates) assert.ok(body.includes(gate));
  assert.ok(page.body.includes('href="/station/PTCK"'));
});

test('a line page lists every stop in order', () => {
  const { stations } = catalog.lines.find((line) => line.code === 'LN2');
  const links = [...pageAt('/lines/LN2').body.matchAll(/href="\/station\/([^"]+)"/g)].map(([, code]) => code);
  assert.deepEqual(links, stations);
});

test('links on every page lead to real pages', () => {
  for (const path of [...ownPaths, '/journey/AIIMS/RCK', '/nope']) {
    for (const [, href] of pageAt(path).body.matchAll(/href="(\/[^"]*)"/g)) {
      if (!href.startsWith('/api')) assert.equal(pageAt(href).status, 200, `${path} links to ${href}`);
    }
  }
});

test('structured data parses, and claims no ratings', () => {
  for (const path of ownPaths) {
    const block = headTags(pageAt(path)).match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
    assert.ok(block, path);
    const data = JSON.parse(block[1]);
    assert.equal(data['@context'], 'https://schema.org');
    assert.ok(data['@graph'].length > 0);
    assert.doesNotMatch(block[1], /aggregateRating|ratingValue|"review/i, path);
  }
  const graph = pageAt('/station/NM01').graph;
  assert.ok(!JSON.stringify(graph).includes('geo'), 'an interpolated position is published as a real one');
});

test('text from the address cannot break out of the HTML', () => {
  const path = '/"><script>alert(1)</script>';
  assert.doesNotMatch(rootHtml(pageAt(path), path), /<script>alert/);
});

test('the share image exists and robots.txt points at the sitemap', () => {
  assert.ok(headTags(pageAt('/')).includes(`${ORIGIN}/social/app.png`));
  assert.ok(fs.existsSync('public/social/app.png'));
  const robots = fs.readFileSync('public/robots.txt', 'utf8');
  assert.match(robots, new RegExp(`^Sitemap: ${ORIGIN}/sitemap\\.xml$`, 'm'));
  // Blocking the API would leave a crawler looking at an error on every page.
  assert.doesNotMatch(robots, /^Disallow: \/(api.*)?$/m);
});

function loadDocumentTitle({ canonical, title }) {
  const link = canonical === null ? null : { href: canonical };
  global.document = { title, querySelector: () => link };
  const { documentTitle } = load('src/seo/documentTitle.web.ts');
  return { link, show: (name, params) => (document.title = documentTitle.formatter({}, name && { name, params })) };
}

test('the app keeps the title the Worker sent, then names each page it moves to', () => {
  const landing = pageAt('/station/DSTO');
  const { link, show } = loadDocumentTitle(landing);
  assert.equal(show(undefined), landing.title);
  // The app's map spells this one "Dwarka Sector-21".
  assert.equal(show('StationDetail', { stationCode: 'DSTO' }), landing.title);
  assert.equal(link.href, `${ORIGIN}/station/DSTO`);

  for (const [name, params, path] of [
    ['StationDetail', { stationCode: 'RCK', stationName: 'RAJIV CHOWK' }, '/station/RCK'],
    ['LineStations', { lineCode: 'LN2' }, '/lines/LN2'],
    ['JourneyResults', { fromCode: 'AIIMS', toCode: 'RCK' }, '/journey/AIIMS/RCK'],
    ['Home', undefined, '/'],
  ]) {
    assert.equal(show(name, params), pageAt(path).title);
    assert.equal(link.href, ORIGIN + path);
  }
});

test('the app titles the first page itself when the Worker did not', () => {
  const { show } = loadDocumentTitle({ canonical: null, title: 'Delhi NCR Metro' });
  assert.equal(show('StationDetail', { stationCode: 'RCK' }), pageAt('/station/RCK').title);
  assert.equal(show('StationDetail', { stationCode: 'ZZZZ' }), 'ZZZZ metro station | NCR Metro');
});
