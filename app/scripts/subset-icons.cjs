/**
 * Writes the part of Ionicons the app draws to `assets/icons`.
 *
 * The full font is 390 KB for 1,357 icons, and the app uses about 120. Metro
 * swaps in these files wherever `@expo/vector-icons` asks for its own (see
 * `metro.config.js`).
 *
 * Run it after using a new icon, from `app`. It needs uv, or pyftsubset on the
 * path:
 *
 *   node scripts/subset-icons.cjs
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const app = path.resolve(__dirname, '..');
const vendor = path.join(app, 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons');
const allIcons = require(path.join(vendor, 'glyphmaps/Ionicons.json'));

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

/**
 * Every string in the source that is also an icon name. Icons often reach
 * `<Ionicons>` through a table or a function, so this looks at all strings
 * and accepts a few extra glyphs for words like "time" and "link".
 */
function usedIcons() {
  const names = new Set();
  for (const file of [path.join(app, 'App.tsx'), ...sourceFiles(path.join(app, 'src'))]) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    const visit = (node) => {
      if (ts.isStringLiteralLike(node) && Object.hasOwn(allIcons, node.text)) names.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...names].sort();
}

function write() {
  const icons = Object.fromEntries(usedIcons().map((name) => [name, allIcons[name]]));
  const out = path.join(app, 'assets/icons');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'Ionicons.json'), `${JSON.stringify(icons, null, 2)}\n`);

  const args = [
    path.join(vendor, 'Fonts/Ionicons.ttf'),
    `--unicodes=${Object.values(icons).map((code) => code.toString(16)).join(',')}`,
    `--output-file=${path.join(out, 'Ionicons.ttf')}`,
    '--no-hinting',
    '--drop-tables+=FFTM',
  ];
  try {
    execFileSync('pyftsubset', args, { stdio: 'inherit' });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    execFileSync('uvx', ['--from', 'fonttools', 'pyftsubset', ...args], { stdio: 'inherit' });
  }
  console.log(`${Object.keys(icons).length} icons, ${fs.statSync(path.join(out, 'Ionicons.ttf')).size} bytes`);
}

module.exports = { allIcons, usedIcons };
if (require.main === module) write();
