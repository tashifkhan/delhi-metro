/**
 * Stops a web build that would ship more than it should.
 *
 * It reads the exported files, not the source: `index.html` and the scripts it
 * loads up front. `build:web` runs this last, so `deploy:web` can't publish a
 * build that fails.
 */
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');

/** Gzipped size of the scripts that load before Plan shows. Raise it on purpose, not by accident. */
const FIRST_DOWNLOAD_BUDGET = 375_000;

/** `files` maps every exported script's address to its contents. Returns what is wrong. */
function problemsWith(html, files) {
  const problems = [];
  const first = Array.from(html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g), (match) => match[1]);
  if (first.length === 0) problems.push('index.html loads no scripts');

  let size = 0;
  for (const file of first) {
    if (file in files) size += gzipSync(files[file], { level: 9 }).length;
    else problems.push(`index.html loads ${file}, which was not exported`);
  }
  if (size > FIRST_DOWNLOAD_BUDGET) {
    problems.push(`the first download is ${size} bytes gzipped, over the ${FIRST_DOWNLOAD_BUDGET} budget`);
  }

  for (const [file, code] of Object.entries(files)) {
    // How the worklets plugin stores a worklet's source for the native UI thread.
    const worklets = code.match(/\bcode:"(?:async )?function/g)?.length ?? 0;
    if (worklets > 0) problems.push(`${file} has the source of ${worklets} worklets, which browsers never read`);
  }
  return { problems, size };
}

module.exports = { FIRST_DOWNLOAD_BUDGET, problemsWith };

if (require.main === module) {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  const folder = '_expo/static/js/web';
  const names = fs.readdirSync(path.join(dist, folder)).filter((name) => name.endsWith('.js'));
  const files = Object.fromEntries(
    names.map((name) => [`/${folder}/${name}`, fs.readFileSync(path.join(dist, folder, name), 'utf8')]),
  );
  const { problems, size } = problemsWith(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), files);
  if (problems.length > 0) {
    console.error(`Web build check failed:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`Web build check passed: the first download is ${size} bytes gzipped.`);
}
