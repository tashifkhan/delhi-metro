const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { FIRST_DOWNLOAD_BUDGET, problemsWith } = require('../scripts/check-web-build.cjs');

const html = '<head></head><body><script src="/js/index.js" defer></script></body>';

test('a web build passes when it is small and has no worklet source', () => {
  assert.deepEqual(problemsWith(html, { '/js/index.js': 'run()', '/js/later.js': 'map()' }).problems, []);
});

test('worklet source fails the build, in the first download or a later one', () => {
  // Minified output of the worklets plugin without `omitNativeOnlyData`.
  const worklet = 'const t={code:"function mapTsx1(){const{x}=this.__closure;return x}"};';
  for (const file of ['/js/index.js', '/js/later.js']) {
    const files = { '/js/index.js': 'run()', '/js/later.js': 'map()', [file]: worklet };
    assert.match(problemsWith(html, files).problems.join(), new RegExp(`${file} has the source of 1 worklets`));
  }
});

test('the budget covers the scripts the page loads up front, and only those', () => {
  // Random text, so gzip can't shrink it below the budget.
  const big = randomBytes(FIRST_DOWNLOAD_BUDGET).toString('base64');
  assert.match(problemsWith(html, { '/js/index.js': big }).problems.join(), /over the \d+ budget/);
  assert.deepEqual(problemsWith(html, { '/js/index.js': 'run()', '/js/later.js': big }).problems, []);
});

test('a page that names a missing script, or none, fails', () => {
  assert.match(problemsWith(html, {}).problems.join(), /was not exported/);
  assert.match(problemsWith('<head></head>', {}).problems.join(), /loads no scripts/);
});

test('build:web runs the check last, so a deploy cannot skip it', () => {
  const { scripts } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.match(scripts['build:web'], /&& node scripts\/check-web-build\.cjs dist$/);
  assert.match(scripts['deploy:web'], /^bun run build:web && /);
});

for (const name of ['babel.config.js', 'app.json']) test(`changing ${name} drops what Metro cached under the old one`, () => {
  const version = () => {
    const file = require.resolve('../metro.config.js');
    delete require.cache[file];
    return require(file).cacheVersion;
  };
  const config = path.resolve(name);
  const read = fs.readFileSync;
  const before = version();
  assert.equal(version(), before);
  try {
    fs.readFileSync = (file, ...rest) =>
      file === config ? Buffer.concat([read(file), Buffer.from('// edited')]) : read(file, ...rest);
    assert.notEqual(version(), before);
  } finally {
    fs.readFileSync = read;
  }
});
