const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const esbuild = require('esbuild');

const BUILD = { bundle: true, write: false, format: 'cjs', platform: 'node' };

function evaluate(entry, { outputFiles }) {
  const loaded = new Module(entry);
  loaded._compile(outputFiles[0].text, `${entry}.cjs`);
  return loaded.exports;
}

/** Bundle a TypeScript entry point and load it, following its imports. */
const load = (entry) => evaluate(entry, esbuild.buildSync({ ...BUILD, entryPoints: [entry] }));

const { currentAddress, pageAt, headTags, rootHtml, sitemap, HAS_CONTENT } = load('worker/site.ts');
const { navigationLinking, defaultParser, findFocusedRoute } = evaluate(
  'linking',
  esbuild.buildSync({
    ...BUILD,
    stdin: {
      contents: `export { getStateFromPath as defaultParser, findFocusedRoute } from '@react-navigation/core';
        export { navigationLinking } from './src/navigation/linking';`,
      resolveDir: process.cwd(),
    },
  }),
);

/** The screen and params the app opens for an address, or null when it has none for it. */
function opens(address) {
  const state = (navigationLinking.getStateFromPath ?? defaultParser)(address, navigationLinking.config);
  return state ? findFocusedRoute(state) : null;
}

/** Every screen in the linking config with the segments of its path. */
function routes(screens = navigationLinking.config.screens, parent = []) {
  return Object.entries(screens).flatMap(([screen, config]) => {
    const parts = [...parent, ...(config.path ?? (typeof config === 'string' ? config : '')).split('/').filter(Boolean)];
    return config.screens ? routes(config.screens, parts) : [{ screen, parts }];
  });
}
const ROUTES = routes();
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

test('a screen nobody has written a page for does not pass for the front page', async () => {
  const addScreen = {
    name: 'add-screen',
    setup: (build) =>
      build.onLoad({ filter: /navigation\/linking\.ts$/ }, ({ path }) => ({
        loader: 'ts',
        contents: fs.readFileSync(path, 'utf8').replace("About: 'about',", "About: 'about', Extra: 'extra',"),
      })),
  };
  const site = evaluate('site', await esbuild.build({ ...BUILD, entryPoints: ['worker/site.ts'], plugins: [addScreen] }));
  const [page, home] = [site.pageAt('/extra'), site.pageAt('/')];
  assert.equal(page.status, 200);
  assert.equal(page.app, true);
  assert.equal(page.index, false);
  assert.equal(page.canonical, null);
  assert.notEqual(page.title, home.title);
  assert.notEqual(page.body, home.body);
  assert.doesNotMatch(site.headTags(page), /rel="canonical"|og:url/);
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
  const paths = ['/nope', '/lines/LN2/extra', '/station', '/station/RCK/gates', '/map/nowhere', '/%E0%A4%A'];
  paths.push('/settings/nonsense', '/settings/offline/x', '/about/us', '/journey', '/journey/AIIMS', '/journey/AIIMS/RCK/x');
  for (const path of paths) {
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

test('codes in lower case open the same page, with the upper-case address as canonical', () => {
  for (const [path, canonical] of [
    ['/station/rck', '/station/RCK'],
    ['/map/station/Rck', '/station/RCK'],
    ['/station/nm01', '/station/NM01'],
    ['/lines/ln2', '/lines/LN2'],
    ['/lines/aqua', '/lines/AQUA'],
    ['/journey/aiims/rck', '/journey/AIIMS/RCK'],
  ]) {
    const page = pageAt(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.canonical, ORIGIN + canonical);
    assert.equal(page.title, pageAt(canonical).title);
    assert.equal(page.body, pageAt(canonical).body);
  }
  assert.equal(currentAddress('/station/sky'), '/station/SKRP');
});

test('the app reads lower-case codes as upper case under every tab', () => {
  const values = { stationCode: 'rck', lineCode: 'ln2', fromCode: 'aiims', toCode: 'nm01' };
  const withCodes = ROUTES.filter(({ parts }) => parts.some((part) => part.startsWith(':')));
  assert.equal(withCodes.length, 7);
  for (const { screen, parts } of withCodes) {
    const path = parts.map((part) => values[part.slice(1)] ?? part).join('/');
    const route = opens(path);
    assert.equal(route.name, screen, path);
    for (const name of parts.filter((part) => part.startsWith(':')).map((part) => part.slice(1))) {
      assert.equal(route.params[name], values[name].toUpperCase(), `${name} in /${path}`);
    }
  }
});

test('a code in the path beats one in the query', () => {
  for (const [address, params] of [
    ['/station/RCK?stationCode=ndi', { stationCode: 'RCK' }],
    ['/station/RCK?station%43ode=ndi&stationName=Rajiv+Chowk', { stationCode: 'RCK', stationName: 'Rajiv Chowk' }],
    ['/map/station/rck?stationCode=a&stationCode=b', { stationCode: 'RCK' }],
    ['/lines/LN2?lineCode=ln3', { lineCode: 'LN2' }],
    ['/journey/AIIMS/RCK?fromCode=ndi&toCode=ndi&strategy=least-distance', { fromCode: 'AIIMS', toCode: 'RCK', strategy: 'least-distance' }],
    ['/lines?q=rajiv', { q: 'rajiv' }],
    ['/map', undefined],
  ]) {
    assert.deepEqual(opens(address).params && { ...opens(address).params }, params, address);
  }
});

test('the Worker serves a page exactly where the app has a screen', () => {
  const addresses = ['/', '/map', '/saved/', '/station/RCK', '/station/rck', '/station/%52CK', '//station/RCK//', '/lines/station'];
  addresses.push('/%73tation/RCK', '/lin%65s', '/STATION/RCK', '/nope', '/%ZZ', '/settings/%ZZ', '/station/A%2FB');
  addresses.push('/station/%ZZ', '/lines/%', '/map/station/%E0%A4%A', '/journey/AIIMS/%ZZ');
  for (const address of addresses) {
    let route = null;
    try {
      route = opens(address);
    } catch {
      // A malformed escape. The app throws on it and draws nothing.
    }
    const page = pageAt(address);
    assert.equal(page.app, route !== null, `${address}: the app opens ${route?.name ?? 'nothing'}`);
    if (route === null) assert.equal(page.status, 404, address);
    else if (route.name === 'StationDetail' && page.status === 200) {
      assert.equal(page.canonical, `${ORIGIN}/station/${route.params.stationCode}`, address);
    }
  }
});

test('a redirect always stays on this site and settles', () => {
  for (const address of ['/station/sky', '/station/sky/', '/station/sky//', '//station/sky', '///station//sky//']) {
    assert.equal(currentAddress(address), '/station/SKRP', address);
    assert.equal(currentAddress(currentAddress(address)), null);
  }
  assert.equal(currentAddress('//lines/station/jrmj'), '/lines/station/JRMR');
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

test('interchanges follow the same rule as the app', () => {
  const changes = (line) =>
    pageAt(`/lines/${line}`).body.split('<li>').slice(1).filter((row) => /<span>(Change for|Interchange)/.test(row)).map((row) => row.match(/station\/([^"]+)/)[1]);

  // Local and express trains share this track, but only these stops allow a change.
  const ncrtc = ['A10', 'A13', 'A17', 'A21'];
  assert.deepEqual(changes('RRTS'), ncrtc);
  assert.deepEqual(changes('MRTS'), ncrtc);
  assert.match(pageAt('/lines/MRTS').description, /with 4 interchanges/);
  assert.match(text(pageAt('/station/A17').body), /Begumpul is an interchange on the Namo Bharat and Meerut Metro\./);
  assert.match(text(pageAt('/station/A11').body), /Partapur is a station on/);

  // The Green Line meets itself here, so there is no other line to name.
  assert.ok(changes('LN5').includes('APMN'));
  assert.match(text(pageAt('/station/APMN').body), /Ashok Park Main is an elevated interchange on/);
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

test('the text before the app follows a pinned theme and stays out of the installed app', () => {
  const tags = headTags(pageAt('/'));
  // The boot script sets `color-scheme` from the stored theme, and these follow it.
  assert.match(tags, /#prerender\{[^}]*color:CanvasText/);
  assert.match(tags, /#prerender a\{color:LinkText/);
  assert.match(tags, /@media \(display-mode:standalone\)\{#prerender\{display:none\}\}/);
});

test('a page the app does not start on keeps its text in the installed app too', () => {
  assert.equal(pageAt('/nope').app, false);
  assert.doesNotMatch(headTags(pageAt('/nope')), /display-mode/);
  assert.match(headTags(pageAt('/station/ZZZZ')), /display-mode/);
});

function loadDocumentTitle({ canonical, title }) {
  let link = canonical === null ? null : { href: canonical, remove: () => (link = null) };
  global.document = {
    title,
    querySelector: () => link,
    createElement: () => ({ remove: () => (link = null) }),
    head: { appendChild: (element) => (link = element) },
  };
  const { documentTitle } = load('src/seo/documentTitle.web.ts');
  return {
    canonical: () => link?.href ?? null,
    show: (name, params) => (document.title = documentTitle.formatter({}, name && { name, params })),
  };
}

test('the app hands React Navigation the formatter, or stations are titled by route name', () => {
  assert.match(fs.readFileSync('App.tsx', 'utf8'), /<NavigationContainer[^]*?documentTitle=\{documentTitle\}/);
});

test('the app keeps the title the Worker sent, then names each page it moves to', () => {
  const landing = pageAt('/station/DSTO');
  const { canonical, show } = loadDocumentTitle(landing);
  assert.equal(show(undefined), landing.title);
  // The app's map spells this one "Dwarka Sector-21".
  assert.equal(show('StationDetail', { stationCode: 'DSTO' }), landing.title);
  assert.equal(canonical(), `${ORIGIN}/station/DSTO`);

  for (const [name, params, path] of [
    ['StationDetail', { stationCode: 'RCK', stationName: 'RAJIV CHOWK' }, '/station/RCK'],
    ['StationDetail', { stationCode: 'NM01', stationName: 'Noida Sector 51' }, '/station/NM01'],
    ['LineStations', { lineCode: 'LN2' }, '/lines/LN2'],
    ['JourneyResults', { fromCode: 'AIIMS', toCode: 'RCK' }, '/journey/AIIMS/RCK'],
    ['Home', undefined, '/'],
  ]) {
    assert.equal(show(name, params), pageAt(path).title);
    assert.equal(canonical(), ORIGIN + path);
  }

  // An address nobody chose is worse than none: Safari then shares the address bar.
  show('Extra');
  assert.equal(canonical(), null);
  show('MetroMap');
  assert.equal(canonical(), `${ORIGIN}/map`);
});

test('a tab opened for the first time is titled as the screen it opens on', () => {
  // Its stack has not mounted yet, so React Navigation reports the tab itself.
  const { canonical, show } = loadDocumentTitle(pageAt('/about'));
  show('About');
  for (const [tab, params, path] of [
    ['SavedTab', undefined, '/saved'],
    ['NetworkTab', undefined, '/lines'],
    ['AlertsTab', undefined, '/notifications'],
    ['MapTab', undefined, '/map'],
    ['HomeTab', undefined, '/'],
    ['HomeTab', { screen: 'Settings', initial: false }, '/settings'],
    ['NetworkTab', { screen: 'StationDetail', params: { stationCode: 'RCK', stationName: 'RAJIV CHOWK' } }, '/station/RCK'],
  ]) {
    assert.equal(show(tab, params), pageAt(path).title, tab);
    assert.equal(canonical(), ORIGIN + path);
  }
});

test('the app titles the first page itself when the Worker did not', () => {
  const { canonical, show } = loadDocumentTitle({ canonical: null, title: 'Delhi NCR Metro' });
  assert.equal(show('StationDetail', { stationCode: 'RCK' }), pageAt('/station/RCK').title);
  assert.equal(show('StationDetail', { stationCode: 'ZZZZ' }), 'ZZZZ metro station | NCR Metro');
  // Offline there is no canonical link to start with. Moving on adds the right one.
  show('MetroMap');
  assert.equal(canonical(), `${ORIGIN}/map`);
});
