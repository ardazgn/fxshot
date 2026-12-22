// Pure helpers of the admin panel (no DOM): formatting, filter -> query mapping, codec detection.
import type { I18nKey } from '../i18n';

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

/** `m:ss`, or `h:mm:ss` from one hour on. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  const total = Math.round(ms / 1000);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** Local time `YYYY-MM-DD HH:mm:ss`; '-' for an unparsable value. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** Relative age as an i18n key and count (`time.now` has no count). */
export function relativeTime(iso: string, nowMs: number): { key: I18nKey; n: number } | null {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return null;
  const s = Math.max(0, Math.round((nowMs - at) / 1000));
  if (s < 60) return { key: 'time.now', n: 0 };
  if (s < 3600) return { key: 'time.min', n: Math.floor(s / 60) };
  if (s < 86400) return { key: 'time.hour', n: Math.floor(s / 3600) };
  return { key: 'time.day', n: Math.floor(s / 86400) };
}

export function shortHash(sha: string, n = 16): string {
  return typeof sha === 'string' ? sha.slice(0, n) : '';
}

export interface GalleryFilters {
  player: string;
  text: string;
  kind: '' | 'image' | 'video' | 'replay';
  source: string;
  /** 'only' = flagged entries only, anything else = all */
  flagged: string;
}

/** Filter bar state -> `list` op args (empty fields are left out). */
export function filtersToQuery(f: GalleryFilters, before?: string): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  const player = f.player.trim();
  const text = f.text.trim();
  if (player) q.player = player;
  if (text) q.text = text;
  if (f.kind) q.kind = f.kind;
  if (f.source) q.source = f.source;
  if (f.flagged === 'only') q.flagged = true;
  if (before) q.before = before;
  return q;
}

/** Looks for the WebM CodecID in the head of a file: 'vp9', 'vp8' or null. */
export function detectWebmCodec(head: Uint8Array): 'vp8' | 'vp9' | null {
  const n = Math.min(head.length, 8192);
  for (let i = 0; i + 5 <= n; i++) {
    if (head[i] === 0x56 && head[i + 1] === 0x5f && head[i + 2] === 0x56 && head[i + 3] === 0x50) {
      if (head[i + 4] === 0x39) return 'vp9';
      if (head[i + 4] === 0x38) return 'vp8';
    }
  }
  return null;
}

export function mseMime(codec: 'vp8' | 'vp9'): string {
  return `video/webm; codecs="${codec}"`;
}

/** First https link among an entry's targets: { name, url }. */
export function firstHttpsLink(targets: Record<string, { ok: boolean; url?: string }>): { name: string; url: string } | null {
  for (const [name, r] of Object.entries(targets)) {
    if (r.ok && typeof r.url === 'string' && r.url.startsWith('https://')) return { name, url: r.url };
  }
  return null;
}

/** Keeps a pasted number inside [lo, hi]. */
export function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(n)));
}

/** Percentage 0..100 of a transfer. */
export function percent(done: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(100, Math.max(0, Math.floor((done / total) * 100)));
}

// ---- presentation helpers (pure) -----------------------------------------------------------------------

/** `HH:mm` in local time; '' for an unparsable value. */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** Local calendar day `YYYY-MM-DD` (the grouping key of the gallery). */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** "Today" / "Yesterday" / "18 December Monday" (localised by Intl) for a gallery day header. */
export function dayLabel(day: Date, now: Date, locale: string, today: string, yesterday: string): string {
  const k = dayKey(day);
  if (k === dayKey(now)) return today;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (k === dayKey(y)) return yesterday;
  const tag = locale === 'tr' ? 'tr-TR' : 'en-US';
  return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'long', weekday: 'long' }).format(day);
}

export interface DayGroup<T> {
  key: string;
  /** local noon of that day (safe against DST edges) */
  date: Date;
  items: T[];
}

/** Groups items (already newest first) by local day, keeping their order. Items with a bad time go to the last group. */
export function groupByDay<T>(items: readonly T[], timeOf: (x: T) => string): DayGroup<T>[] {
  const out: DayGroup<T>[] = [];
  const index = new Map<string, DayGroup<T>>();
  for (const it of items) {
    const d = new Date(timeOf(it));
    const bad = Number.isNaN(d.getTime());
    const key = bad ? 'unknown' : dayKey(d);
    let g = index.get(key);
    if (!g) {
      g = { key, date: bad ? new Date(0) : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12), items: [] };
      index.set(key, g);
      out.push(g);
    }
    g.items.push(it);
  }
  return out;
}

/** The eight Mantine colours avatars are drawn from. */
export const AVATAR_COLORS = ['#fa5252', '#e64980', '#be4bdb', '#7950f2', '#4c6ef5', '#15aabf', '#12b886', '#fd7e14'] as const;

/** Stable colour of a name (same name, same colour). */
export function avatarColor(name: string): string {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

/** Up to two initials: first letters of the first two words, or the first two letters of one word. */
export function initials(name: string): string {
  // FiveM colour codes (`~r~`, `^1`) are not part of the name
  const clean = name.replace(/~[a-zA-Z]~|\^\d/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (!clean) return '?';
  const words = clean.split(/\s+/);
  const chars = words.length > 1 ? [Array.from(words[0]!)[0]!, Array.from(words[1]!)[0]!] : Array.from(words[0]!).slice(0, 2);
  return chars.join('').toUpperCase();
}

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
}

/** `#rrggbb` + alpha -> `rgba(r,g,b,a)`; a bad colour falls back to the default accent. */
export function hexToRgba(hex: string, alpha: number): string {
  const v = isHexColor(hex) ? hex : '#228be6';
  const n = parseInt(v.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.min(1, Math.max(0, alpha))})`;
}

export type PingTone = 'none' | 'green' | 'yellow' | 'red';

/** green below 80 ms, yellow below 150 ms, red from there; a negative ping is unknown. */
export function pingTone(ping: number): PingTone {
  if (!Number.isFinite(ping) || ping < 0) return 'none';
  return ping < 80 ? 'green' : ping < 150 ? 'yellow' : 'red';
}

/** Preset chips that fit under `max`; never empty (falls back to `max` itself). */
export function presetsUpTo(presets: readonly number[], max: number): number[] {
  const m = Math.max(1, Math.floor(Number.isFinite(max) ? max : 1));
  const list = presets.filter((p) => p <= m);
  return list.length ? list : [m];
}

/** Keeps the chosen seconds legal after a limit change or a pasted value. */
export function clampSeconds(v: unknown, min: number, max: number, fallback: number): number {
  return clampInt(v, min, Math.max(min, max), Math.min(Math.max(min, max), Math.max(min, fallback)));
}
