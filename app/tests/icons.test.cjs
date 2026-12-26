const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { allIcons, usedIcons } = require('../scripts/subset-icons.cjs');

const bundled = JSON.parse(fs.readFileSync('assets/icons/Ionicons.json', 'utf8'));
const REGENERATE = 'run `node scripts/subset-icons.cjs`';

/** Code points a TrueType font maps to a glyph, from its format 4 `cmap` table. */
function codePoints(file) {
  const font = fs.readFileSync(file);
  let cmap = 0;
  for (let i = 0, at = 12; i < font.readUInt16BE(4); i++, at += 16) {
    if (font.toString('latin1', at, at + 4) === 'cmap') cmap = font.readUInt32BE(at + 8);
  }
  const found = new Set();
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const table = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(table) !== 4) continue;
    const segments = font.readUInt16BE(table + 6) / 2;
    for (let s = 0; s < segments; s++) {
      const end = font.readUInt16BE(table + 14 + s * 2);
      const start = font.readUInt16BE(table + 16 + segments * 2 + s * 2);
      for (let code = start; code <= end && code !== 0xffff; code++) found.add(code);
    }
  }
  return found;
}

test('every icon the app names is in the bundled font', () => {
  const missing = usedIcons().filter((name) => !Object.hasOwn(bundled, name));
  assert.deepEqual(missing, [], REGENERATE);

  const drawn = codePoints('assets/icons/Ionicons.ttf');
  const undrawn = Object.keys(bundled).filter((name) => !drawn.has(bundled[name]));
  assert.deepEqual(undrawn, [], REGENERATE);
});

test('the bundled icons still match the installed Ionicons', () => {
  for (const [name, code] of Object.entries(bundled)) {
    assert.equal(code, allIcons[name], `${name} moved, ${REGENERATE}`);
  }
});
