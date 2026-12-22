// Settings an admin with `fxshot.settings` may change in the panel. Pure. A change is an override that lies over
// config.json (which is never written); everything that is not listed here (targets, webhooks, keys, folders, command
// names) stays in the file and never reaches the panel.
import type { Config } from './config';

export type SettingValue = boolean | number | string;

export type SettingSpec = { path: string } & (
  | { type: 'bool' }
  | { type: 'int'; min: number; max: number; unit: 's' | 'days' | '' }
  /** `options` are what the panel offers; any whole number in range is accepted, so a value from the file stays valid */
  | { type: 'pick'; min: number; max: number; options: readonly number[]; unit: 'fps' | 'p' | 's' }
  | { type: 'quality'; scale: 'image' | 'video' }
  /** bytes; 0 = off */
  | { type: 'size' }
  | { type: 'enum'; options: readonly string[] }
  | { type: 'text'; max: number }
);

export const SETTING_GROUPS = {
  replay: [
    { path: 'replay.enabled', type: 'bool' },
    { path: 'replay.seconds', type: 'int', min: 5, max: 120, unit: 's' },
    { path: 'replay.fps', type: 'pick', min: 5, max: 30, options: [10, 15, 20, 30], unit: 'fps' },
    { path: 'replay.height', type: 'pick', min: 240, max: 1080, options: [360, 480, 540, 720, 1080], unit: 'p' },
  ],
  report: [
    { path: 'report.enabled', type: 'bool' },
    { path: 'report.screenshot', type: 'bool' },
    { path: 'report.replaySeconds', type: 'int', min: 1, max: 120, unit: 's' },
    { path: 'report.cooldownSeconds', type: 'pick', min: 0, max: 86400, options: [0, 30, 60, 120, 300, 600], unit: 's' },
    { path: 'report.flag', type: 'bool' },
  ],
  capture: [
    { path: 'defaultClip.duration', type: 'int', min: 1, max: 600, unit: 's' },
    { path: 'maxClipSeconds', type: 'int', min: 1, max: 600, unit: 's' },
    { path: 'defaultClip.quality', type: 'quality', scale: 'video' },
    { path: 'defaultClip.height', type: 'pick', min: 72, max: 2160, options: [480, 720, 1080, 1440], unit: 'p' },
    { path: 'defaultClip.fps', type: 'pick', min: 1, max: 60, options: [15, 30, 60], unit: 'fps' },
    { path: 'defaultImage.encoding', type: 'enum', options: ['png', 'jpg', 'webp'] },
    { path: 'defaultImage.quality', type: 'quality', scale: 'image' },
  ],
  live: [
    { path: 'live.enabled', type: 'bool' },
    { path: 'live.maxHeight', type: 'pick', min: 144, max: 1080, options: [360, 480, 720, 1080], unit: 'p' },
    { path: 'live.maxFps', type: 'pick', min: 1, max: 60, options: [15, 30, 60], unit: 'fps' },
    { path: 'live.maxWatchPerAdmin', type: 'int', min: 1, max: 9, unit: '' },
    { path: 'live.maxSessions', type: 'int', min: 1, max: 32, unit: '' },
    { path: 'live.notifyPlayer', type: 'bool' },
  ],
  storage: [
    { path: 'retention.days', type: 'int', min: 0, max: 3650, unit: 'days' },
    { path: 'retention.maxTotalBytes', type: 'size' },
    { path: 'retention.warnTotalBytes', type: 'size' },
  ],
  watermark: [
    { path: 'watermark.enabled', type: 'bool' },
    { path: 'watermark.text', type: 'text', max: 200 },
    { path: 'watermark.position', type: 'enum', options: ['top-left', 'top-right', 'bottom-left', 'bottom-right'] },
  ],
} as const satisfies Record<string, readonly SettingSpec[]>;

export type SettingGroup = keyof typeof SETTING_GROUPS;
export const SETTINGS: ReadonlyMap<string, SettingSpec> = new Map((Object.values(SETTING_GROUPS) as (readonly SettingSpec[])[]).flat().map((s) => [s.path, s]));

export type SettingValues = Record<string, SettingValue>;

/** Answer of the ops `settings` and `settingsSave`. */
export interface SettingsInfo {
  /** what counts now */
  values: SettingValues;
  /** what config.json says */
  file: SettingValues;
  /** paths changed in the panel */
  changed: string[];
  /** config.json's upper limits for clips */
  caps: { maxFps: number; maxVideoHeight: number };
}

export const MAX_SIZE_GB = 10240;

/** The value if it is allowed for this setting, else undefined. Nothing is adjusted: the panel sends exact values. */
export function checkSetting(s: SettingSpec, v: unknown): SettingValue | undefined {
  const int = (min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined);
  switch (s.type) {
    case 'bool':
      return typeof v === 'boolean' ? v : undefined;
    case 'int':
    case 'pick':
      return int(s.min, s.max);
    case 'size':
      return int(0, MAX_SIZE_GB * 1024 ** 3);
    case 'quality':
      return typeof v === 'number' && v >= 0 && v <= 1 ? v : undefined;
    case 'enum':
      return typeof v === 'string' && s.options.includes(v) ? v : undefined;
    case 'text': {
      if (typeof v !== 'string') return undefined;
      // eslint-disable-next-line no-control-regex
      const text = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      // "convar:x" is how config.json reads secrets: from the panel it would print one onto the picture
      return text === '' || Array.from(text).length > s.max || /^convar:/i.test(text) ? undefined : text;
    }
  }
}

/** `settingsSave` args `{ set: { path: value }, dryRun? }`; null when anything in it is unknown or not allowed. */
export function parseSettingsSave(args: unknown): { set: SettingValues; dryRun: boolean } | null {
  if (typeof args !== 'object' || args === null) return null;
  const { set, dryRun } = args as Record<string, unknown>;
  if (typeof set !== 'object' || set === null || Array.isArray(set) || (dryRun !== undefined && typeof dryRun !== 'boolean')) return null;
  const out: SettingValues = {};
  for (const [path, raw] of Object.entries(set)) {
    const spec = SETTINGS.get(path);
    const v = spec && checkSetting(spec, raw);
    if (v === undefined) return null;
    out[path] = v;
  }
  return Object.keys(out).length > 0 ? { set: out, dryRun: dryRun === true } : null;
}

/** The stored overrides (JSON text). What is unreadable or no longer allowed is dropped. */
export function parseStoredSettings(text: string | null | undefined): SettingValues {
  const out: SettingValues = {};
  let o: unknown;
  try {
    o = JSON.parse(text || '{}');
  } catch {
    return out;
  }
  if (typeof o !== 'object' || o === null) return out;
  for (const [path, raw] of Object.entries(o)) {
    const spec = SETTINGS.get(path);
    const v = spec && checkSetting(spec, raw);
    if (v !== undefined) out[path] = v;
  }
  return out;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/** config.json (parsed) with the overrides laid over it; the input is not changed. */
export function overlay(raw: unknown, set: SettingValues): Rec {
  const out: Rec = isRec(raw) ? { ...raw } : {};
  for (const [path, v] of Object.entries(set)) {
    const [a, b] = path.split('.') as [string, string?];
    if (b === undefined) out[a] = v;
    else out[a] = { ...(isRec(out[a]) ? (out[a] as Rec) : {}), [b]: v };
  }
  return out;
}

export function readSettings(config: Config): SettingValues {
  const out: SettingValues = {};
  for (const path of SETTINGS.keys()) {
    const [a, b] = path.split('.') as [string, string?];
    const top = (config as unknown as Rec)[a];
    out[path] = (b === undefined ? top : (top as Rec)[b]) as SettingValue;
  }
  return out;
}

/** Does this change make every player's PC work harder? (The replay buffer records all the time.) */
export function raisesReplayLoad(now: SettingValues, set: SettingValues): boolean {
  const next = { ...now, ...set };
  if (next['replay.enabled'] !== true) return false;
  return now['replay.enabled'] !== true || ['replay.fps', 'replay.height'].some((p) => Number(next[p]) > Number(now[p]));
}
