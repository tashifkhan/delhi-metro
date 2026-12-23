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

/** The service over an API that answers until `fail` is set. */
function loadService({ stored = null, writes = true, stations = {}, lines = {} } = {}) {
  const api = { fail: false, answer: {} };
  const service = new (load('src/services/dmrcService.ts', {
    '../network': { OPERATORS: ['dmrc', 'nmrc', 'ncrtc'] },
    '../offline/reader': { planOffline: async () => null, fromPack: async () => null },
    './offlineStore': { offlineStore: { get: async (key) => lines[key] ?? null, put: async () => 200 } },
    '../storage/popularRoutesRepository': {
      popularRoutesRepository: {
        savePlannedJourney: async () => {
          if (!writes) throw new Error('storage is full');
        },
        getPlannedJourney: async () => stored,
      },
    },
    '../storage/stationSearchCacheRepository': {
      stationSearchCacheRepository: {
        getStations: async (network) => stations[network] ?? null,
        saveStations: async () => {
          if (!writes) throw new Error('storage is full');
        },
      },
    },
  }).DmrcService)({
    get: async (path) => {
      if (api.fail === true || path.includes(api.fail)) throw new Error('the API is down');
      return api.answer;
    },
  });
  return { api, service };
}

const trip = { fromStationCode: 'RCK', toStationCode: 'HCC', strategy: 'least-distance' };

test('a fare that could not be refreshed is marked as saved, with the time it was fetched', async () => {
  for (const journeyTime of [undefined, '2026-12-26T18:00:00.000']) {
    const { api, service } = loadService({ stored: { plan: 'an older plan', savedAt: 1 } });
    const live = await service.planJourneyWithLocalCache({ ...trip, journeyTime });
    assert.equal(live.fromCache, false);

    api.fail = true;
    const again = await service.planJourneyWithLocalCache({ ...trip, journeyTime }, { ...live, savedAt: 123 });
    assert.equal(again.data, live.data);
    assert.equal(again.fromCache, true);
    assert.equal(again.savedAt, 123);
  }
});

test('a plan for a chosen time is never answered from storage', async () => {
  const { api, service } = loadService({ stored: { plan: 'an older plan', savedAt: 1 } });
  api.fail = true;
  await assert.rejects(service.planJourneyWithLocalCache({ ...trip, journeyTime: '2026-12-26T18:00:00.000' }));
  assert.equal((await service.planJourneyWithLocalCache(trip)).data, 'an older plan');
});

test('a fresh plan stays fresh when it cannot be stored', async () => {
  const { api, service } = loadService({ stored: { plan: 'an older plan', savedAt: 1 }, writes: false });
  const plan = await service.planJourneyWithLocalCache(trip);
  assert.equal(plan.data, api.answer);
  assert.equal(plan.fromCache, false);
});

test('one operator failing dates the merged line list by its saved part', async () => {
  const { api, service } = loadService();
  api.answer = [{ line_code: 'A' }];
  const live = await service.getAllLinesAcrossNetworks();
  assert.equal(live.fromCache, false);

  api.fail = '/nmrc/';
  // The other two answer again and are stored at 200.
  const parts = { ...live.parts, nmrc: { savedAt: 123, fromCache: false } };
  const again = await service.getAllLinesAcrossNetworks({ ...live, parts });
  assert.equal(again.data.length, 3);
  assert.equal(again.fromCache, true);
  assert.equal(again.savedAt, 123);
});

test('a newer plan is not replaced by an older stored one, however often a refresh fails', async () => {
  const { api, service } = loadService({ stored: { plan: 'an older plan', savedAt: 1 }, writes: false });
  const live = await service.planJourneyWithLocalCache(trip);

  api.fail = true;
  const first = await service.planJourneyWithLocalCache(trip, live);
  const second = await service.planJourneyWithLocalCache(trip, first);
  assert.equal(second.data, live.data);
  assert.equal(second.savedAt, live.savedAt);
  assert.equal(second.fromCache, true);

  api.fail = false;
  assert.equal((await service.planJourneyWithLocalCache(trip, second)).fromCache, false);
});

test('each operator in the line list keeps its own newest answer', async () => {
  const older = { payload: [{ line_code: 'OLDER' }], savedAt: 50 };
  const { api, service } = loadService({ lines: { 'lines:nmrc': older } });
  api.fail = true;
  // Delhi's copy is from long before Noida's, which the merged date must not hide.
  const shown = {
    data: [{ line_code: 'LN1', network: 'dmrc' }, { line_code: 'AQUA', network: 'nmrc' }],
    savedAt: 10,
    fromCache: true,
    parts: { dmrc: { savedAt: 10, fromCache: true }, nmrc: { savedAt: 90, fromCache: true } },
  };
  const again = await service.getAllLinesAcrossNetworks(shown);
  assert.equal(again.data.map((line) => line.line_code).join(), 'LN1,AQUA');
  assert.equal(again.savedAt, 10);
  assert.equal(again.parts.nmrc.savedAt, 90);
});

test('saved line lists are dated by the oldest one', async () => {
  const saved = (code, savedAt) => ({ payload: [{ line_code: code }], savedAt });
  const { service } = loadService({ lines: { 'lines:dmrc': saved('LN1', 10), 'lines:nmrc': saved('AQUA', 90) } });
  assert.equal((await service.getCachedLines()).savedAt, 10);
});

test('station lists keep the newest answer too, and survive a failed write', async () => {
  const code = (catalog) => catalog.stations.map((station) => station.station_code).join();
  const { api, service } = loadService({ stations: { dmrc: [{ station_code: 'OLDER' }] }, writes: false });
  api.answer = [{ station_code: 'NEW' }];
  const live = await service.getAllStationsAcrossNetworks();
  assert.equal(code(live), 'NEW,NEW,NEW');
  assert.equal(live.live, true);

  api.fail = true;
  const first = await service.getAllStationsAcrossNetworks(live);
  const second = await service.getAllStationsAcrossNetworks(first);
  assert.equal(code(second), 'NEW,NEW,NEW');
  assert.equal(second.live, false);
});

test("yesterday's line status is reported as last known when no operator answers", async () => {
  const { serviceNow } = load('src/utils/lineStatus.ts', {});
  const names = { dmrc: 'Delhi Metro', nmrc: 'Noida Metro', ncrtc: 'Namo Bharat & Meerut' };
  const day = new Date(2026, 11, 25, 21, 10).getTime();
  const { api, service } = loadService({
    lines: { 'lines:dmrc': { payload: [{ name: 'Red', status: 'Normal Service' }], savedAt: day } },
  });
  api.fail = true;
  const answer = await service.getAllLinesAcrossNetworks();
  const now = serviceNow({ ...answer, isFetching: false }, ['dmrc', 'nmrc', 'ncrtc'], names);
  assert.match(now.gap, /^Current line status isn't available\. Last known /);

  // Delhi answers again. The others never have, so they still can't be called normal.
  api.fail = 'ncr';
  api.answer = [{ name: 'Red', status: 'Normal Service' }];
  const partly = await service.getAllLinesAcrossNetworks(answer);
  assert.equal(
    serviceNow({ ...partly, isFetching: false }, ['dmrc', 'nmrc', 'ncrtc'], names).gap,
    "Current status isn't available for Namo Bharat & Meerut.",
  );
});
