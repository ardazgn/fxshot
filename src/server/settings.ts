// Settings changed in the panel: kept as JSON in the resource KVP and laid over config.json. The one live Config object
// is updated in place, so every module that holds it sees the change at once.
import { mergeConfig } from '../shared/config';
import type { Config } from '../shared/config';
import { overlay, parseStoredSettings, readSettings } from '../shared/settings';
import type { SettingValue, SettingValues, SettingsInfo } from '../shared/settings';

export interface SettingChange {
  path: string;
  from: SettingValue;
  to: SettingValue;
}

export interface SettingsDeps {
  /** the live config, as config.json alone gives it */
  config: Config;
  /** config.json, parsed */
  raw: unknown;
  getConvar: (name: string, def?: string) => string;
  kvp: { get: () => string | null | undefined; set: (v: string | null) => void };
  /** after a save that changed something */
  onChange: (changes: SettingChange[]) => void;
}

const SECTIONS = ['defaultClip', 'defaultImage', 'retention', 'watermark', 'replay', 'live', 'report'] as const;

export function createSettings(d: SettingsDeps) {
  const file = readSettings(d.config);
  let overrides = parseStoredSettings(d.kvp.get());

  const configWith = (set: SettingValues): Config => mergeConfig(overlay(d.raw, set), d.getConvar).config;

  function apply(): void {
    const next = configWith(overrides);
    d.config.maxClipSeconds = next.maxClipSeconds;
    for (const s of SECTIONS) Object.assign(d.config[s], next[s]);
  }

  /** The value of the file is no override: later edits of config.json count again. */
  const merged = (set: SettingValues): SettingValues =>
    Object.fromEntries(Object.entries({ ...overrides, ...set }).filter(([p, v]) => v !== file[p]));

  if (Object.keys(overrides).length > 0) apply();

  return {
    file,
    info: (): SettingsInfo => ({
      values: readSettings(d.config),
      file,
      changed: Object.keys(overrides),
      caps: { maxFps: d.config.maxFps, maxVideoHeight: d.config.maxVideoHeight },
    }),
    /** what the config would be after `save(set)` */
    preview: (set: SettingValues): Config => configWith(merged(set)),
    /** Stores checked values; returns what really changed (a value can be held back by a limit). */
    save(set: SettingValues): SettingChange[] {
      const before = readSettings(d.config);
      overrides = merged(set);
      d.kvp.set(Object.keys(overrides).length > 0 ? JSON.stringify(overrides) : null);
      apply();
      const changes = Object.entries(readSettings(d.config))
        .filter(([p, v]) => v !== before[p])
        .map(([path, to]) => ({ path, from: before[path]!, to }));
      if (changes.length > 0) d.onChange(changes);
      return changes;
    },
  };
}

export type Settings = ReturnType<typeof createSettings>;
