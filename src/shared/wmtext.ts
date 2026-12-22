// 9.5 NUI watermark text and placement (the server side resolution lives in watermark.ts). Pure.
import type { WatermarkSpec } from './protocol';

const p2 = (n: number) => String(n).padStart(2, '0');

/** Replaces `{date}` (YYYY-MM-DD) and `{time}` (HH:MM:SS) with the local time of `now`. */
export function fillWatermarkTemplate(text: string, now: Date): string {
  const date = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  const time = `${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`;
  return text.replace(/\{date\}/g, date).replace(/\{time\}/g, time);
}

/** Font height in px for an output of `outH` px. */
export function watermarkFontPx(spec: Pick<WatermarkSpec, 'size'>, outH: number): number {
  return Math.max(8, Math.round(spec.size * outH));
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where the texture of `texW` x `texH` goes in an output of `outW` x `outH` (top-left origin). Margin is 1.5 % of
 * the height; a texture wider than the space left is scaled down (aspect kept).
 */
export function watermarkLayout(position: WatermarkSpec['position'], outW: number, outH: number, texW: number, texH: number): Box {
  const margin = Math.round(outH * 0.015);
  const room = Math.max(1, outW - 2 * margin);
  const s = texW > room ? room / texW : 1;
  const w = texW * s;
  const h = texH * s;
  const x = position.endsWith('left') ? margin : outW - margin - w;
  const y = position.startsWith('top') ? margin : outH - margin - h;
  return { x, y, w, h };
}
