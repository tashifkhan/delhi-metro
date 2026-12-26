const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const query = require('@tanstack/react-query');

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

const OPERATORS = ['dmrc', 'nmrc', 'ncrtc'];

/**
 * The app's own hooks and query client over React Query's real observers, in a
 * browser that has gone offline. `stored` and `pack` are what the phone holds.
 */
function offlineApp({ stored = {}, pack = null, plan = null } = {}) {
  const network = { up: false };
  const api = {
    get: async (url) => {
      if (network.slow) return new Promise(() => {});
      if (!network.up) throw new TypeError('Failed to fetch');
      return url.includes('/stations/search')
        ? [{ id: 1, station_code: `LIVE-${url.split('/')[3]}`, station_name: 'Live', metro_lines: [] }]
        : [];
    },
  };
  const storage = {
    '../network': { OPERATORS, useMetroNetwork: () => ({ network: 'dmrc' }) },
    '../offline/reader': {
      fromPack: async (pick) => pack && { payload: pick(pack), savedAt: 5 },
      planOffline: async () => plan && { plan, savedAt: 5 },
    },
    './offlineStore': { offlineStore: { get: async () => null, put: async () => Date.now() } },
    '../storage/popularRoutesRepository': {
      popularRoutesRepository: {
        getPlannedJourney: async () => null,
        savePlannedJourney: async () => {},
        getPopularRoutes: async () => [{ routeKey: 'RCK_HCC' }],
      },
    },
    '../storage/stationSearchCacheRepository': {
      stationSearchCacheRepository: {
        getStations: async (operator) => stored[operator] ?? null,
        saveStations: async () => {},
      },
    },
  };
  const service = new (load('src/services/dmrcService.ts', storage).DmrcService)(api);
  const { queryClient } = load('src/api/queryClient.ts', { '@tanstack/react-query': query });
  queryClient.mount();

  // One observer per `useQuery` call, in order, as React keeps them for a screen.
  const observers = [];
  let calls = 0;
  const useQuery = (options) => {
    // No cleanup timers, which would hold the test open for the app's 30 minutes.
    const full = queryClient.defaultQueryOptions({ ...options, gcTime: Infinity });
    const at = calls++;
    if (!observers[at]) {
      observers[at] = new query.QueryObserver(queryClient, full);
      observers[at].subscribe(() => {});
    }
    const result = observers[at].getOptimisticResult(full);
    observers[at].setOptions(full);
    return result;
  };
  const render = (hook) => {
    calls = 0;
    return hook();
  };
  const mocks = {
    ...storage,
    react: { useMemo: (make) => make(), useEffect: () => {} },
    '@tanstack/react-query': { ...query, useQuery, useQueryClient: () => queryClient },
    '../di/DIContext': { useDI: () => ({ dmrcService: service }) },
  };
  query.onlineManager.setOnline(false);

  return {
    network,
    render,
    hooks: { ...load('src/hooks/useDmrcQueries.ts', mocks), ...load('src/hooks/useNetworkQueries.ts', mocks) },
    /** Renders the hook until `done`, the way a screen would. */
    async settle(hook, done) {
      for (let i = 0; i < 300; i++) {
        const result = render(hook);
        if (done(result)) return result;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return render(hook);
    },
    close() {
      observers.forEach((observer) => observer.destroy());
      queryClient.clear();
      queryClient.unmount();
      query.onlineManager.setOnline(true);
    },
  };
}

const station = (code) => ({ id: 1, station_code: code, station_name: code, metro_lines: [], station_facility: [] });

test('stations saved on the phone are found after going offline, and refresh on reconnect', async () => {
  const app = offlineApp({ stored: { nmrc: [station('NM05')] } });
  try {
    const search = () => app.hooks.useStationSearchQuery('nm05');
    const found = await app.settle(search, ({ data, fetchStatus }) => data.length > 0 && fetchStatus === 'idle');
    assert.equal(found.data[0]?.station_code, 'NM05');
    assert.equal(found.data[0].network, 'nmrc');

    app.network.up = true;
    query.onlineManager.setOnline(true);
    const all = () => app.hooks.useStationsQuery();
    const live = await app.settle(all, ({ data }) => data?.some((s) => s.station_code === 'LIVE-dmrc'));
    assert.equal(live.data.length, 3, 'every operator, not only the one that was saved');
  } finally {
    app.close();
  }
});

test('with nothing saved, stations come from the offline pack', async () => {
  const app = offlineApp({ pack: { stations: (operator) => (operator === 'nmrc' ? [station('NM09')] : []) } });
  try {
    const found = await app.settle(() => app.hooks.useStationsQuery(), ({ data }) => data?.length > 0);
    assert.equal(found.data?.[0]?.station_code, 'NM09');
  } finally {
    app.close();
  }
});

test('a journey asked for after going offline is planned from the pack instead of waiting', async () => {
  const app = offlineApp({ plan: { source: 'offline' } });
  try {
    const ask = () => app.hooks.useJourneyPlanCachedQuery('RCK', 'HCC', 'least-distance');
    const answer = await app.settle(ask, ({ data }) => Boolean(data));
    assert.equal(answer.data?.source, 'offline');
    assert.equal(answer.savedAt, 5);
  } finally {
    app.close();
  }
});

test('frequent trips, which only exist on the phone, load after going offline', async () => {
  const app = offlineApp();
  try {
    const trips = await app.settle(() => app.hooks.usePopularRoutesQuery(5), ({ data }) => Boolean(data));
    assert.equal(trips.data?.[0]?.routeKey, 'RCK_HCC');
  } finally {
    app.close();
  }
});

test('only the same trip keeps its plan on screen while another one loads', async () => {
  const app = offlineApp({ plan: { source: 'offline' } });
  try {
    const ask = (from, to, strategy, time) => () => app.hooks.useJourneyPlanCachedQuery(from, to, strategy, time);
    await app.settle(ask('RCK', 'HCC', 'least-distance'), ({ data }) => Boolean(data));

    app.network.slow = true;
    const fewer = app.render(ask('RCK', 'HCC', 'minimum-interchange'));
    assert.equal(fewer.data?.source, 'offline');
    assert.equal(fewer.isPlaceholderData, true);
    assert.equal(fewer.savedAt, 5, 'it is still a saved copy while it stands in');
    assert.ok(app.render(ask('RCK', 'HCC', 'minimum-interchange', '2026-12-26T18:00:00.000')).data);

    for (const [from, to] of [['HCC', 'RCK'], ['RCK', 'NDI'], ['NDI', 'HCC']]) {
      app.render(ask('RCK', 'HCC', 'least-distance'));
      const other = app.render(ask(from, to, 'least-distance'));
      assert.equal(other.data, undefined, `${from} to ${to} must not show the fare from Rajiv Chowk`);
      assert.equal(other.isPending, true);
    }
  } finally {
    app.close();
  }
});
