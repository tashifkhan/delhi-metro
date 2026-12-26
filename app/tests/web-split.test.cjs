const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const WEB = ['.web.tsx', '.web.ts', '.tsx', '.ts', '/index.ts', ''];

function resolve(from, request) {
  const base = path.resolve(path.dirname(from), request);
  return WEB.map((ending) => base + ending).find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
}

/** Everything a file imports at load time, leaving out types and `import()`. */
function imports(file) {
  if (!/\.tsx?$/.test(file)) return [];
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  return source.statements.flatMap((node) => {
    const loads =
      (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly);
    return loads ? [node.moduleSpecifier.text] : [];
  });
}

test('the first web download has no terrain, Reanimated or gesture handler', () => {
  const heavy = new Set([
    'react-native-reanimated',
    'react-native-gesture-handler',
    'react-native-worklets',
    'terrain.json',
  ]);
  const found = [];
  const seen = new Set();
  const visit = (file, trail) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const request of imports(file)) {
      if (heavy.has(path.basename(request))) found.push([...trail, request].join(' > '));
      const next = request.startsWith('.') && resolve(file, request);
      if (next) visit(next, [...trail, path.basename(next)]);
    }
  };
  visit(path.resolve('App.tsx'), ['App.tsx']);

  assert.ok(seen.has(path.resolve('src/navigation/screens.web.tsx')), 'the walk never reached the navigators');
  assert.deepEqual(found, []);
});

test('the exported page names the files it loads later, once each', () => {
  const { listChunks } = require('../scripts/list-web-chunks.cjs');
  const html = '<head></head><body><script src="/_expo/static/js/web/index-1.js" defer></script></body>';
  const files = ['/_expo/static/js/web/index-1.js', '/_expo/static/js/web/laterScreens-2.js'];
  const listed = listChunks(html, files);

  // How `public/sw.js` finds what to store with the page.
  const stored = [...listed.matchAll(/(?:src|href)="(\/_expo\/static\/[^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(stored, ['/_expo/static/js/web/laterScreens-2.js', '/_expo/static/js/web/index-1.js']);
  assert.equal(listChunks(listed, files), listed);
});
