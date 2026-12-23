const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(path) {
  const source = fs.readFileSync(path, 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
}

/**
 * The web store and the catalog cache, running against an in-memory
 * localStorage. Native uses the same catalog cache over SQLite, so the
 * fallback rules checked here are the rules both platforms share.
 */
function loadCache({ pack = null } = {}) {
  const storage = new Map();
  const listeners = [];
  const sandbox = {
    window: {
      addEventListener: (type, listener) => type === 'storage' && listeners.push(listener),
      localStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
      },
    },
  };

  function require(name) {
    if (name === './webStore') return evaluate('src/storage/webStore.ts');
    if (name === './offlineStore') return evaluate('src/storage/offlineStore.web.ts');
    // The offline pack, when the test loads one: selectors over plain data.
    if (name === '../offline/reader') {
      return {
        fromPack: async (pick) => {
          if (!pack) return null;
          const payload = pick(pack);
          return payload == null || (Array.isArray(payload) && payload.length === 0) ? null : { payload, savedAt: 7 };
        },
      };
    }
    throw new Error(`unexpected import ${name}`);
  }

  function evaluate(path) {
    const exports = {};
    vm.runInNewContext(transpile(path), { exports, require, ...sandbox });
    return exports;
  }

  return {
    cache: evaluate('src/storage/catalogCache.ts').catalogCache,
    // The store reads `window` from this sandbox, not from the test.
    window: sandbox.window,
    /** Another tab storing a value, which this one hears about. */
    otherTab(key, value) {
      if (key === null) storage.clear();
      else storage.set(key, JSON.stringify(value));
      listeners.forEach((listener) => listener({ key }));
    },
  };
}

function same(actual, expected) {
  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
}

test('a failed catalog read returns the stored copy and says so', async () => {
  const { cache } = loadCache();

  const live = await cache.lines('dmrc', async () => [{ line_code: 'RED' }]);
  assert.equal(live.fromCache, false);
  assert.equal(live.data[0].line_code, 'RED');

  const stored = await cache.lines('dmrc', async () => {
    throw new Error('offline');
  });
  assert.equal(stored.fromCache, true);
  assert.equal(stored.data[0].line_code, 'RED');
  assert.equal(stored.savedAt, live.savedAt);
});

test('a live response replaces the stored copy', async () => {
  const { cache } = loadCache();
  await cache.notifications('nmrc', async () => [{ id: 1 }]);

  const fresh = await cache.notifications('nmrc', async () => [{ id: 2 }]);
  assert.equal(fresh.fromCache, false);
  assert.equal(fresh.data[0].id, 2);

  const stored = await cache.notifications('nmrc', async () => {
    throw new Error('offline');
  });
  same(stored.data, [{ id: 2 }]);
});

test('a catalog that was never fetched still fails when the network does', async () => {
  const { cache } = loadCache();

  await assert.rejects(
    cache.stationDetail('dmrc', 'KB', async () => {
      throw new Error('offline');
    }),
    { message: 'offline' },
  );
});

test('each network keeps its own copy', async () => {
  const { cache } = loadCache();
  await cache.lines('dmrc', async () => ['delhi']);

  await assert.rejects(
    cache.lines('nmrc', async () => {
      throw new Error('offline');
    }),
    { message: 'offline' },
  );

  const delhi = await cache.lines('dmrc', async () => {
    throw new Error('offline');
  });
  same(delhi.data, ['delhi']);
});

test('a failed refresh keeps the answer on screen and marks it as a saved copy', async () => {
  const { cache } = loadCache();
  const older = await cache.lines('dmrc', async () => ['stored before']);
  const live = { data: ['delhi'], savedAt: older.savedAt + 123, fromCache: false };

  const again = await cache.lines(
    'dmrc',
    async () => {
      throw new Error('offline');
    },
    live,
  );
  same(again.data, ['delhi']);
  assert.equal(again.fromCache, true);
  assert.equal(again.savedAt, live.savedAt, 'the time it was fetched, not the time the refresh failed');
});

const down = async () => {
  throw new Error('offline');
};

test('the newest answer survives repeated failed refreshes when it could not be stored', async () => {
  const { cache } = loadCache();
  const older = await cache.lines('dmrc', async () => ['older, stored']);
  const newest = { data: ['newest'], savedAt: older.savedAt + 1000, fromCache: false };

  const first = await cache.lines('dmrc', down, newest);
  const second = await cache.lines('dmrc', down, first);
  for (const copy of [first, second]) {
    same(copy, { data: ['newest'], savedAt: newest.savedAt, fromCache: true });
  }

  const back = await cache.lines('dmrc', async () => ['live again'], second);
  assert.equal(back.fromCache, false);
  same((await cache.lines('dmrc', down, back)).data, ['live again']);
});

test('a newer copy stored by another tab is used after a failed refresh', async () => {
  const { cache, otherTab } = loadCache();
  const mine = await cache.lines('dmrc', async () => ['from this tab']);
  same((await cache.lines('dmrc', down)).data, ['from this tab']);

  otherTab('dmrc:offline:lines:dmrc', { payload: ['from the other tab'], savedAt: mine.savedAt + 1000 });
  same(await cache.lines('dmrc', down, mine), {
    data: ['from the other tab'],
    savedAt: mine.savedAt + 1000,
    fromCache: true,
  });

  otherTab('dmrc:appSettings', {});
  same((await cache.lines('dmrc', down)).data, ['from the other tab']);
  otherTab(null);
  await assert.rejects(cache.lines('dmrc', down), /offline/);
});

test('a stored answer replaces an older one on screen', async () => {
  const { cache } = loadCache();
  const stored = await cache.lines('dmrc', async () => ['stored']);
  const shown = { data: ['older'], savedAt: stored.savedAt - 1000, fromCache: true };
  same((await cache.lines('dmrc', down, shown)).data, ['stored']);
});

test('an older offline pack never replaces an answer the app already had', async () => {
  const { cache } = loadCache({ pack: { lines: () => ['from the pack'] } });
  const shown = { data: ['had'], savedAt: 1000, fromCache: true };
  same((await cache.lines('dmrc', down, shown)).data, ['had']);
  same((await cache.lines('dmrc', down)).data, ['from the pack']);
});

test('the stored station catalog drops the facility lists', () => {
  const exports = {};
  vm.runInNewContext(transpile('src/storage/stationCatalog.ts'), { exports });
  const stored = exports.toStoredStation({
    id: 1,
    station_name: 'Kashmere Gate',
    station_code: 'KG',
    station_facility: [{ name: 'ATM', class_name: 'atm', image: { title: '', file: '' } }],
    metro_lines: [{ line_code: 'RED' }],
    network: 'dmrc',
  });
  assert.equal('station_facility' in stored, false);
  assert.equal(stored.station_code, 'KG');

  const restored = exports.asSearchResult(stored);
  assert.equal(JSON.stringify(restored.station_facility), '[]');
  assert.equal(restored.metro_lines[0].line_code, 'RED');
});

test('a failed write does not turn a good response into an error', async () => {
  const { cache, window: sandboxWindow } = loadCache();
  const original = sandboxWindow.localStorage.setItem;
  sandboxWindow.localStorage.setItem = () => {
    throw new Error('full');
  };

  try {
    const result = await cache.lines('dmrc', async () => ['delhi']);
    same(result.data, ['delhi']);
    assert.equal(result.fromCache, false);
  } finally {
    sandboxWindow.localStorage.setItem = original;
  }
});

test('a catalog never fetched online comes from the offline pack', async () => {
  const lines = [{ id: 1, name: 'Aqua Line', network: 'nmrc' }];
  const { cache } = loadCache({ pack: { lines: (network) => (network === 'nmrc' ? lines : []) } });
  const offline = async () => { throw new Error('offline'); };
  const result = await cache.lines('nmrc', offline);
  same(result, { data: lines, savedAt: 7, fromCache: true });
  await assert.rejects(cache.lines('dmrc', offline), /offline/, 'an operator missing from the pack still fails');
});
