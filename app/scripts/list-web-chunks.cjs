/**
 * Names the files the page loads later in the exported `index.html`: scripts
 * fetched with `import()`, and the icon font.
 *
 * The service worker stores the files the HTML names, so without this a file
 * would be missing offline until someone had opened a screen that needs it.
 * `build:web` runs this after the export.
 *
 * Browsers ignore a `rel` they don't know. `prefetch` would download the file
 * at the lowest priority, and a link straight to the map would wait for that.
 */
const fs = require('node:fs');
const path = require('node:path');

function listChunks(html, files) {
  const later = files.filter((file) => !html.includes(file));
  const links = later.map((file) => `<link rel="loaded-later" href="${file}" />`).join('');
  return html.replace('</head>', `${links}</head>`);
}

module.exports = { listChunks };

if (require.main === module) {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  const page = path.join(dist, 'index.html');
  const filesIn = (folder, ending) =>
    fs.readdirSync(path.join(dist, folder)).filter((name) => name.endsWith(ending)).map((name) => `/${folder}/${name}`);
  const files = [...filesIn('_expo/static/js/web', '.js'), ...filesIn('assets/assets/icons', '.ttf')];
  fs.writeFileSync(page, listChunks(fs.readFileSync(page, 'utf8'), files));
}
