// Roboto (latin + latin-ext, 400/500/700) as @font-face rules with base64 woff2 data URLs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WEIGHTS = [400, 500, 700];
const SUBSETS = ['latin-ext', 'latin'];

function unicodeRange(root, subset, weight) {
  const css = readFileSync(join(root, `node_modules/@fontsource/roboto/${weight}.css`), 'utf8');
  const block = css.split('/* ').find((x) => x.startsWith(`roboto-${subset}-${weight}-normal */`));
  const m = block && /unicode-range:\s*([^;]+);/.exec(block);
  if (!m) throw new Error(`no unicode-range for roboto-${subset}-${weight} in fontsource ${weight}.css`);
  return m[1].trim();
}

export function fontCss(root) {
  const rules = [];
  for (const subset of SUBSETS) {
    for (const weight of WEIGHTS) {
      const file = join(root, `node_modules/@fontsource/roboto/files/roboto-${subset}-${weight}-normal.woff2`);
      const b64 = readFileSync(file).toString('base64');
      rules.push(
        `@font-face{font-family:FxpRoboto;font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${b64}) format("woff2");unicode-range:${unicodeRange(root, subset, weight)}}`,
      );
    }
  }
  return rules.join('\n');
}
