const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const code = ts.transpileModule(fs.readFileSync('src/utils/lineStatus.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const lineStatus = {};
vm.runInNewContext(code, { exports: lineStatus, Set });

test("each operator's wording for a running line counts as normal", () => {
  for (const status of ['Normal Service', 'Operational', ' normal service ', 'OPERATIONAL']) {
    assert.equal(lineStatus.isLineNormal(status), true, status);
  }
});

test('anything else is a disruption, including a missing status', () => {
  for (const status of ['Delayed due to signalling issue', 'Services suspended', '', null, undefined]) {
    assert.equal(lineStatus.isLineNormal(status), false, String(status));
  }
});

const OPERATORS = ['dmrc', 'nmrc'];
const NAMES = { dmrc: 'Delhi Metro', nmrc: 'Noida Metro' };
const YESTERDAY = new Date(2026, 11, 25, 21, 10).getTime();
const live = { savedAt: Date.now(), fromCache: false };
const saved = { savedAt: YESTERDAY, fromCache: true };
const line = (name, network, status = 'Normal Service') => ({ name, network, status });
const service = (query, operators = OPERATORS) =>
  lineStatus.serviceNow({ isFetching: false, ...query }, operators, NAMES);

test('service is only called normal when every operator answered just now', () => {
  const data = [line('Red', 'dmrc'), line('Aqua', 'nmrc')];
  assert.equal(service({ data, parts: { dmrc: live, nmrc: live } }).gap, null);

  const old = service({ data, parts: { dmrc: saved, nmrc: saved } });
  assert.match(old.gap, /^Current line status isn't available\. Last known .*25.*\.$/);
  assert.equal(old.isCurrent(data[0]), false);
});

test('a saved disruption is not shown as happening now', () => {
  const data = [line('Red', 'dmrc', 'Delayed'), line('Aqua', 'nmrc', 'Delayed')];
  const now = service({ data, parts: { dmrc: saved, nmrc: live } });
  assert.equal(now.disrupted.map((l) => l.name).join(), 'Aqua');
  assert.match(now.gap, /^Current status isn't available for Delhi Metro\. Last known /);
});

test('an operator that gave no answer is named, not left out', () => {
  const now = service({ data: [line('Red', 'dmrc')], parts: { dmrc: live } });
  assert.equal(now.gap, "Current status isn't available for Noida Metro.");
  assert.equal(service({}).gap, "Current line status isn't available.");
  assert.equal(service({ data: [line('Red', 'dmrc')], parts: { dmrc: live } }, ['dmrc']).gap, null);
});

test('while the first request is out, status is being checked', () => {
  const data = [line('Red', 'dmrc')];
  assert.equal(service({ data, parts: { dmrc: saved }, isFetching: true }).checking, true);
  assert.equal(service({ data, parts: { dmrc: live, nmrc: live }, isFetching: true }).checking, false);
});

test('screens ask what is current instead of reading a line\'s status themselves', () => {
  const files = fs.readdirSync('src', { recursive: true }).filter((file) => /\.tsx?$/.test(file));
  const readers = files.filter((file) => /\bisLineNormal\(/.test(fs.readFileSync(`src/${file}`, 'utf8')));
  assert.deepEqual(readers, ['utils/lineStatus.ts']);
});
