// Admin panel op contract (DESIGN 9.6): op names, ACE mapping and argument validation. Pure.
import { CATALOG_SOURCES } from './catalog';
import type { CatalogEntry, CatalogQuery, CatalogSource } from './catalog';
import type { ErrorCode } from './errors';
import { isLiveTransport } from './livetransport';
import type { LiveTransport } from './livetransport';
import { clampLiveParams } from './liveparams';
import type { LiveCaps, LiveParamsPatch } from './liveparams';
import type { CaptureKind } from './protocol';

export const PANEL_OPS = ['players', 'list', 'capture', 'media', 'mediaCancel', 'flag', 'unflag', 'delete', 'verify', 'liveStart', 'liveStop', 'sendTo', 'liveParams', 'liveRate', 'liveRecord', 'captureStop', 'storage', 'cleanup', 'warnLimit', 'settings', 'settingsSave'] as const;
export type PanelOp = (typeof PANEL_OPS)[number];

export type PanelPerm = 'panel' | 'capture' | 'live' | 'manage' | 'settings';
export const PERM_ACE: Record<PanelPerm, string> = {
  panel: 'fxshot.panel',
  capture: 'fxshot.capture',
  live: 'fxshot.live',
  manage: 'fxshot.manage',
  settings: 'fxshot.settings',
};
export const OP_PERM: Record<PanelOp, PanelPerm> = {
  players: 'panel',
  list: 'panel',
  media: 'panel',
  mediaCancel: 'panel',
  verify: 'panel',
  capture: 'capture',
  liveStart: 'live',
  liveStop: 'live',
  liveParams: 'live',
  liveRate: 'live',
  // recording and stopping a recording create or end a capture: they need the capture permission as well
  liveRecord: 'capture',
  captureStop: 'capture',
  flag: 'manage',
  unflag: 'manage',
  delete: 'manage',
  sendTo: 'manage',
  storage: 'manage',
  cleanup: 'manage',
  warnLimit: 'manage',
  settings: 'settings',
  settingsSave: 'settings',
};

export type PanelError = ErrorCode | 'not_found' | 'no_file' | 'live_off' | 'watch_limit';
export type PanelResult<T = unknown> = { ok: true; data: T } | { ok: false; error: PanelError };

export type PanelPerms = Record<PanelPerm, boolean>;

export function isPanelOp(v: unknown): v is PanelOp {
  return typeof v === 'string' && (PANEL_OPS as readonly string[]).includes(v);
}

const RID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export function isRid(v: unknown): v is string {
  return typeof v === 'string' && RID_RE.test(v);
}

function rec(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** `{ id }` -> id */
export function parseIdArgs(args: unknown): string | null {
  const o = rec(args);
  return o && typeof o.id === 'string' && ID_RE.test(o.id) ? o.id : null;
}

/** `{ player }` (number or digit string) -> server id as a string */
export function parsePlayerArgs(args: unknown): string | null {
  const o = rec(args);
  if (!o) return null;
  const p = o.player;
  if (typeof p === 'number' && Number.isInteger(p) && p > 0 && p < 100000) return String(p);
  if (typeof p === 'string' && /^\d{1,5}$/.test(p) && Number(p) > 0) return String(Number(p));
  return null;
}

/** `liveStart {player, transport?}`; null on bad types. */
export function parseLiveStartArgs(args: unknown): { player: string; transport?: LiveTransport } | null {
  const player = parsePlayerArgs(args);
  if (!player) return null;
  const t = (args as Record<string, unknown>).transport;
  if (t === undefined || t === null || t === '') return { player };
  return isLiveTransport(t) ? { player, transport: t } : null;
}

/** `liveParams {player, height?, fps?}` clamped to the config caps. */
export function parseLiveParamsArgs(args: unknown, caps: LiveCaps): { player: string; patch: LiveParamsPatch } | null {
  const o = rec(args);
  const player = parsePlayerArgs(o);
  if (!o || !player) return null;
  const patch = clampLiveParams(o, caps);
  return patch ? { player, patch } : null;
}

/** `liveRate {player, bitrate}` (bits per second; the hub clamps it to the configured range). */
export function parseLiveRateArgs(args: unknown): { player: string; bitrate: number } | null {
  const o = rec(args);
  const player = parsePlayerArgs(o);
  if (!o || !player || typeof o.bitrate !== 'number' || !Number.isFinite(o.bitrate) || o.bitrate < 1000 || o.bitrate > 100_000_000) return null;
  return { player, bitrate: Math.round(o.bitrate) };
}

export function parseSendToArgs(args: unknown): { id: string; target: string } | null {
  const o = rec(args);
  if (!o) return null;
  const id = parseIdArgs(o);
  if (!id || typeof o.target !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(o.target)) return null;
  return { id, target: o.target };
}

const KINDS: readonly CaptureKind[] = ['image', 'video', 'replay'];

/** Catalog filter from the panel's list args; null on bad types. Unknown keys are ignored. */
export function parseListArgs(args: unknown, pageSize: number): CatalogQuery | null {
  const o = args === undefined || args === null ? {} : rec(args);
  if (!o) return null;
  const q: CatalogQuery = { limit: pageSize };
  if (o.player !== undefined && o.player !== null && o.player !== '') {
    if (typeof o.player !== 'string' && typeof o.player !== 'number') return null;
    q.player = String(o.player).slice(0, 64);
  }
  if (o.kind !== undefined && o.kind !== null && o.kind !== '') {
    if (!KINDS.includes(o.kind as CaptureKind)) return null;
    q.kind = o.kind as CaptureKind;
  }
  if (o.source !== undefined && o.source !== null && o.source !== '') {
    if (!CATALOG_SOURCES.includes(o.source as CatalogSource)) return null;
    q.source = o.source as CatalogSource;
  }
  if (o.flagged !== undefined && o.flagged !== null) {
    if (typeof o.flagged !== 'boolean') return null;
    q.flagged = o.flagged;
  }
  if (o.text !== undefined && o.text !== null && o.text !== '') {
    if (typeof o.text !== 'string') return null;
    q.text = o.text.slice(0, 100);
  }
  if (o.before !== undefined && o.before !== null && o.before !== '') {
    if (typeof o.before !== 'string' || o.before.length > 80) return null;
    q.before = o.before;
  }
  return q;
}

export interface CaptureArgs {
  player: string;
  kind: CaptureKind;
  /** only whitelisted keys */
  options: Record<string, unknown>;
  targets?: string[];
  reason?: string;
}

export interface CaptureLimits {
  maxClipSeconds: number;
  replaySeconds: number;
  replayMaxAfter: number;
}

const QUALITIES = ['low', 'medium', 'high', 'max'];

function intIn(v: unknown, lo: number, hi: number): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null;
}

/** Validates `capture` args. Options are rebuilt from a whitelist (quality, duration, before, after). */
export function parseCaptureArgs(args: unknown, limits: CaptureLimits): CaptureArgs | null {
  const o = rec(args);
  if (!o) return null;
  const player = parsePlayerArgs(o);
  if (!player || !KINDS.includes(o.kind as CaptureKind)) return null;
  const kind = o.kind as CaptureKind;
  const given = o.options === undefined || o.options === null ? {} : rec(o.options);
  if (!given) return null;
  const options: Record<string, unknown> = {};
  if (given.quality !== undefined) {
    if (typeof given.quality !== 'string' || !QUALITIES.includes(given.quality)) return null;
    if (kind !== 'replay') options.quality = given.quality;
  }
  if (kind === 'video') {
    const d = intIn(given.duration, 1, limits.maxClipSeconds);
    if (given.duration !== undefined && d === null) return null;
    if (d !== null) options.duration = d;
  } else if (kind === 'replay') {
    const b = intIn(given.before, 1, limits.replaySeconds);
    const a = intIn(given.after, 0, limits.replayMaxAfter);
    if ((given.before !== undefined && b === null) || (given.after !== undefined && a === null)) return null;
    if (b !== null) options.before = b;
    if (a !== null) options.after = a;
  }
  const out: CaptureArgs = { player, kind, options };
  if (o.targets !== undefined && o.targets !== null) {
    if (!Array.isArray(o.targets) || o.targets.length === 0 || o.targets.length > 8 || o.targets.some((t) => typeof t !== 'string' || t.length > 64)) return null;
    out.targets = o.targets as string[];
  }
  if (o.reason !== undefined && o.reason !== null) {
    if (typeof o.reason !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const r = Array.from(o.reason.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()).slice(0, 200).join('');
    if (r) out.reason = r;
  }
  return out;
}

/** What the panel sends the NUI about an entry: no server paths, no signature, thumb inlined as a data URI. */
export interface PanelEntry {
  id: string;
  time: string;
  kind: CaptureKind;
  mime: string;
  bytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
  hasFile: boolean;
  thumb?: string;
  player: { id: number; name: string };
  source: CatalogEntry['source'];
  by?: CatalogEntry['by'];
  reason?: string;
  targets: CatalogEntry['targets'];
  sha256: string;
  signed: boolean;
  flagged: boolean;
  blank: boolean;
  codec?: string;
}

export interface PanelLiveInfo {
  transport: LiveTransport;
  maxWatchPerAdmin: number;
  maxHeight: number;
  maxFps: number;
  height: number;
  fps: number;
  rtcTimeoutSeconds: number;
}

/** Payload of `fxshot:panel:open`. */
export const PANEL_TABS = ['players', 'gallery', 'live'] as const;
/** Where the panel opens (exports `openPanel` / `watchPlayer`): the tab, and a player to show there. */
export interface PanelStart {
  tab: (typeof PANEL_TABS)[number];
  player?: number;
}

/** `{ tab?, player? }`; null on bad values. */
export function parsePanelStart(args: unknown): PanelStart | null {
  const o = rec(args);
  if (!o) return null;
  const tab = o.tab === undefined || o.tab === null ? 'players' : o.tab;
  if (!(PANEL_TABS as readonly unknown[]).includes(tab)) return null;
  if (o.player === undefined || o.player === null) return { tab: tab as PanelStart['tab'] };
  const player = parsePlayerArgs(o);
  return player ? { tab: tab as PanelStart['tab'], player: Number(player) } : null;
}

export interface PanelInfo {
  perms: PanelPerms;
  locale: string;
  pageSize: number;
  /** `panel.accent`, `#rrggbb` */
  accent: string;
  /** resource version ('' when unknown) */
  version: string;
  /** the admin who opened the panel */
  admin: { id: number; name: string };
  /** names of the configured targets (named ones, not disk/callback) */
  targets: string[];
  features: { replay: boolean; live: boolean };
  /** 9.10 live view settings the panel needs */
  live: PanelLiveInfo;
  limits: { maxClipSeconds: number; replaySeconds: number; replayMaxAfter: number };
  /** opened by an export: go here. A panel that is already open only moves there. */
  start?: PanelStart;
}

export interface PanelPlayer {
  id: number;
  name: string;
  ping: number;
  replay: boolean;
  live: boolean;
  watched: boolean;
}
