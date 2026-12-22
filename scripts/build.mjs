// Builds dist/client.js, dist/server.js and dist/ui.html with esbuild.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fontCss } from './fonts.mjs';
import { generateIcons } from './icons.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, 'src/client/main.ts')],
  outfile: join(dist, 'client.js'),
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2020',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
});

await build({
  entryPoints: [join(root, 'src/server/main.ts')],
  outfile: join(dist, 'server.js'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node16',
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
});

const iconCount = generateIcons(root);
const fonts = fontCss(root);

const ui = await build({
  entryPoints: [join(root, 'src/ui/main.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'chrome103',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  // the panel stylesheet picks the inlined Roboto @font-face rules up from here (empty in tests)
  define: { __FXP_FONTS__: JSON.stringify(fonts) },
});
const js = ui.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = readFileSync(join(root, 'src/ui/index.html'), 'utf8');
const marker = '<!--FXSHOT_SCRIPT-->';
if (!html.includes(marker)) throw new Error('index.html is missing ' + marker);
writeFileSync(join(dist, 'ui.html'), html.replace(marker, () => '<script>' + js + '</script>'));

// Live view for an iframe in another resource's NUI
const embed = await build({
  entryPoints: [join(root, 'src/ui/embed/main.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: 'chrome103',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
});
const embedJs = embed.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const embedHtml = readFileSync(join(root, 'src/ui/embed/index.html'), 'utf8');
if (!embedHtml.includes(marker)) throw new Error('embed/index.html is missing ' + marker);
writeFileSync(join(dist, 'embed.html'), embedHtml.replace(marker, () => '<script>' + embedJs + '</script>'));
console.log(`built dist/client.js, dist/server.js, dist/ui.html, dist/embed.html (${iconCount} icons)`);
