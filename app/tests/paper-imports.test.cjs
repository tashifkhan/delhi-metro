const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

test('every Paper import has its own file, so none of them bundles all of Paper', () => {
  require('../babel.config.js');
  const { mappings } = require('react-native-paper/lib/mappings.json');

  const files = ['App.tsx', ...fs.readdirSync('src', { recursive: true }).map((file) => `src/${file}`)];
  const unknown = [];
  for (const file of files.filter((name) => /\.tsx?$/.test(name))) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || node.moduleSpecifier.text !== 'react-native-paper') continue;
      if (node.importClause.isTypeOnly) continue;
      for (const item of node.importClause.namedBindings.elements) {
        const name = (item.propertyName ?? item.name).text;
        if (!item.isTypeOnly && !Object.hasOwn(mappings, name)) unknown.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(unknown, [], 'add the missing names to babel.config.js');
});
