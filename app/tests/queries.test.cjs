const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

/** Runs a source file with the given modules, following its other local imports. */
function load(file, mocks) {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const requireFrom = (request) => {
    if (request in mocks) return mocks[request];
    const base = path.join(path.dirname(file), request);
    if (base.endsWith('.json')) return JSON.parse(fs.readFileSync(base, 'utf8'));
    const next = [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((name) => fs.existsSync(name));
    assert.ok(request.startsWith('.') && next, `unexpected import ${request} in ${file}`);
    return load(next, mocks);
  };
  vm.runInNewContext(outputText, { exports, require: requireFrom });
  return exports;
}

const react = { useMemo: (make) => make(), useEffect: () => {} };

/** The query hooks with React Query replaced by a recorder. */
function loadQueries({ stations, lines } = {}) {
  const asked = [];
  const useQuery = (options) => {
    asked.push(options.queryKey);
    if (options.queryKey[0] === 'stations-unified') return { data: stations };
    if (options.queryKey[0] === 'lines-unified') return { data: lines && { data: lines, fromCache: false } };
    return {};
  };
  const hooks = load('src/hooks/useNetworkQueries.ts', {
    react,
    '@tanstack/react-query': {
      useQuery,
      useQueryClient: () => ({ getQueryData: () => undefined }),
      hashKey: JSON.stringify,
      keepPreviousData: null,
    },
    '../di/DIContext': { useDI: () => ({ dmrcService: {} }) },
    '../network': { useMetroNetwork: () => ({ network: 'dmrc' }) },
    '../storage/catalogCache': {},
  });
  return { hooks, asked };
}

test('replacing fields on a query result reads none of the others', () => {
  const { withFields } = load('src/hooks/useDmrcQueries.ts', {
    react,
    '@tanstack/react-query': {},
    '../di/DIContext': {},
    '../network': {},
    '../storage/catalogCache': {},
  });
  // React Query hands out a proxy like this one, and renders a screen again
  // when a field it has read changes.
  const read = [];
  const result = new Proxy(
    { data: 'envelope', isLoading: false, isFetching: true },
    { get: (target, key) => (read.push(key), target[key]) },
  );

  const query = withFields(result, { data: 'payload' });
  assert.deepEqual(read, []);
  assert.equal(query.data, 'payload');
  assert.equal(query.isLoading, false);
  assert.deepEqual(read, ['isLoading']);
});

test('a link to a Noida station asks Noida before the catalogs load', () => {
  const { hooks, asked } = loadQueries();
  hooks.useStationDetailQuery('nm05');
  assert.equal(asked.at(-1)[0], 'nmrc');

  hooks.useStationsByLineQuery('AQUA');
  assert.equal(asked.at(-1)[0], 'nmrc');

  hooks.useJourneyPlanCachedQuery('RCK', 'NM05', 'least-distance');
  assert.equal(asked.at(-1)[0], 'combined');
});

test('the catalogs outrank the map once they load', () => {
  const { hooks, asked } = loadQueries({
    stations: [{ station_code: 'NM05', network: 'ncrtc' }],
    lines: [{ line_code: 'AQUA', network: 'ncrtc' }],
  });
  hooks.useStationDetailQuery('NM05');
  assert.equal(asked.at(-1)[0], 'ncrtc');

  hooks.useStationsByLineQuery('AQUA');
  assert.equal(asked.at(-1)[0], 'ncrtc');
});

test('stored stations from every operator seed the search', async () => {
  const stored = { dmrc: [{ station_code: 'RCK' }], nmrc: null, ncrtc: [{ station_code: 'Z00' }] };
  const { DmrcService } = load('src/services/dmrcService.ts', {
    '../network': { OPERATORS: ['dmrc', 'nmrc', 'ncrtc'] },
    '../offline/reader': {},
    '../storage/catalogCache': {},
    '../storage/popularRoutesRepository': {},
    '../storage/stationSearchCacheRepository': {
      stationSearchCacheRepository: { getStations: async (network) => stored[network] },
    },
  });

  const stations = await new DmrcService({}).getCachedStations();
  assert.equal(
    JSON.stringify(stations),
    JSON.stringify([{ station_code: 'RCK', network: 'dmrc' }, { station_code: 'Z00', network: 'ncrtc' }]),
  );

  stored.dmrc = stored.ncrtc = null;
  assert.equal(await new DmrcService({}).getCachedStations(), null);
});
