// Creates release/fxshot-<version>.zip with a top-level fxshot/ folder.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from './zip.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const entries = [];

function addFile(rel) {
  const abs = join(root, rel);
  if (!existsSync(abs)) return false;
  entries.push({ name: 'fxshot/' + rel.replace(/\\/g, '/'), data: readFileSync(abs) });
  return true;
}
function addDir(rel) {
  for (const f of readdirSync(join(root, rel)).sort()) {
    const r = rel + '/' + f;
    if (statSync(join(root, r)).isDirectory()) addDir(r);
    else addFile(r);
  }
}

for (const req of ['fxmanifest.lua', 'config.json', 'LICENSE']) {
  if (!addFile(req)) throw new Error('missing ' + req);
}
addFile('README.md');
addFile('README.tr.md');
if (!addFile('THIRD_PARTY_NOTICES.md')) throw new Error('missing THIRD_PARTY_NOTICES.md');
if (!existsSync(join(root, 'dist'))) throw new Error('dist/ missing, run npm run build first');
addDir('dist');

mkdirSync(join(root, 'release'), { recursive: true });
const out = join(root, 'release', `fxshot-${pkg.version}.zip`);
writeFileSync(out, createZip(entries));
console.log('wrote ' + out + ' (' + entries.length + ' files)');
