// The address and the messages of the embedded live view (dist/embed.html). Pure.
import { isLiveTransport } from './livetransport';
import type { LiveTransport } from './livetransport';

export interface EmbedParams {
  /** null: wait for a `fxshot:play` message that names the player */
  player: number | null;
  /** only what the embedding page asked for; the server clamps to its config */
  height?: number;
  fps?: number;
  transport?: LiveTransport;
  fit: 'contain' | 'cover';
  stats: boolean;
}

export type EmbedCommand =
  | { type: 'play'; player?: number; height?: number; fps?: number }
  | { type: 'stop' }
  | { type: 'quality'; height?: number; fps?: number };

function int(v: unknown, lo: number, hi: number): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,5}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : undefined;
}
const heightOf = (v: unknown) => int(v, 144, 1080);
const fpsOf = (v: unknown) => int(v, 1, 60);
const playerOf = (v: unknown) => int(v, 1, 99_999);

/** `?player=12&height=720&fps=30&transport=auto&fit=cover&stats=1` */
export function parseEmbedQuery(search: string): EmbedParams {
  const q = new URLSearchParams(search);
  const height = heightOf(q.get('height'));
  const fps = fpsOf(q.get('fps'));
  const transport = q.get('transport');
  return {
    player: playerOf(q.get('player')) ?? null,
    ...(height !== undefined ? { height } : {}),
    ...(fps !== undefined ? { fps } : {}),
    ...(isLiveTransport(transport) ? { transport } : {}),
    fit: q.get('fit') === 'cover' ? 'cover' : 'contain',
    stats: q.get('stats') === '1',
  };
}

/** `postMessage({ type: 'fxshot:play' | 'fxshot:stop' | 'fxshot:quality', ... })` from the embedding page. */
export function parseEmbedCommand(raw: unknown): EmbedCommand | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  const height = heightOf(m.height);
  const fps = fpsOf(m.fps);
  const quality = { ...(height !== undefined ? { height } : {}), ...(fps !== undefined ? { fps } : {}) };
  if (m.type === 'fxshot:stop') return { type: 'stop' };
  if (m.type === 'fxshot:quality') return height === undefined && fps === undefined ? null : { type: 'quality', ...quality };
  if (m.type !== 'fxshot:play') return null;
  if (m.player === undefined) return { type: 'play', ...quality };
  const player = playerOf(m.player);
  return player === undefined ? null : { type: 'play', player, ...quality };
}
