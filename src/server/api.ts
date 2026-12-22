// Server exports (compat + new API) and command helpers. No FiveM globals.
import type { Config } from '../shared/config';
import type { ErrorCode } from '../shared/errors';
import { applyImageDefaults } from '../shared/options';
import { resolveInside } from '../shared/safepath';
import type { CaptureResult, RequestManager } from './requests';
import { safeCall } from './requests';
import type { Logger } from './targets';

export interface ApiDeps {
  manager: Pick<RequestManager, 'request'>;
  config: Config;
  /** Absolute root for compat `fileName`. */
  compatRoot: string;
  log: Logger;
  /** `GetInvokingResource()`: who called the export (catalog `by.resource`). */
  invokingResource?: () => string | undefined;
}

const COMPAT_EXTS = ['png', 'jpg', 'jpeg', 'webp'] as const;

function asObject(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function createApi(deps: ApiDeps) {
  const { manager, config, log } = deps;

  /** Builds the target list: `options.target` plus an optional `options.discord.webhook` target name. */
  function pickTargets(options: Record<string, unknown>): unknown {
    const base = options.target === undefined || options.target === null ? ['disk'] : Array.isArray(options.target) ? [...options.target] : [options.target];
    const d = asObject(options.discord);
    if (typeof d.webhook === 'string' && !base.includes(d.webhook)) base.push(d.webhook);
    return base;
  }

  type Kind = 'image' | 'video' | 'replay';
  type By = { id?: number | string; name?: string; resource?: string } | undefined;

  function run(kind: Kind, source: 'export' | 'command', by: By, player: unknown, options: unknown, cb: unknown): void {
    const given = asObject(options);
    // fxshot's own API defaults to config.defaultImage (PNG unless changed); the compat exports keep jpg 0.92.
    const o = kind === 'image' ? applyImageDefaults(given, config.defaultImage) : given;
    manager.request(
      {
        player: String(player),
        kind,
        options: o,
        source,
        by,
        targets: pickTargets(o),
        reason: typeof o.reason === 'string' ? o.reason : undefined,
        discordContent: typeof asObject(o.discord).content === 'string' ? (asObject(o.discord).content as string) : undefined,
      },
      (err, result) => safeCall(log, cb, err, result),
    );
  }

  function newApi(kind: Kind) {
    return (player: unknown, options: unknown, cb?: unknown): void => {
      // Lua may call (player, cb) without options.
      if (typeof options === 'function' && cb === undefined) {
        cb = options;
        options = {};
      }
      const resource = deps.invokingResource?.();
      run(kind, 'export', resource ? { resource } : undefined, player, options, cb);
    };
  }

  /** For the chat commands: same pipeline, catalog source `command` with the issuing admin as `by`. */
  function runCommand(kind: Kind, by: { id?: number; name?: string }, player: unknown, options: unknown, cb?: unknown): void {
    run(kind, 'command', by, player, options, cb);
  }

  /** screenshot-basic `requestClientScreenshot(player, options, cb(err, data))`, DESIGN section 5. */
  function requestClientScreenshot(player: unknown, options: unknown, cb?: unknown): void {
    if (typeof options === 'function' && cb === undefined) {
      cb = options;
      options = {};
    }
    const o = asObject(options);
    let diskPath: string | undefined;
    if (o.fileName !== undefined && o.fileName !== null && o.fileName !== '') {
      const r = resolveInside(deps.compatRoot, o.fileName, COMPAT_EXTS);
      if (!r.ok) {
        log.warn(`requestClientScreenshot: fileName rejected (${r.reason}); it must stay inside "${config.compatFileNameRoot}"`);
        safeCall(log, cb, 'bad_request');
        return;
      }
      diskPath = r.path;
    }
    manager.request(
      { player: String(player), kind: 'image', options: o, targets: [diskPath ? 'disk' : 'callback'], diskPath, source: 'compat', by: { resource: deps.invokingResource?.() } },
      (err, result) => {
        if (err !== null || !result) return safeCall(log, cb, err ?? 'capture_failed');
        safeCall(log, cb, false, diskPath ? result.path : result.data);
      },
    );
  }

  return { requestClientScreenshot, requestScreenshot: newApi('image'), requestClip: newApi('video'), requestReplay: newApi('replay'), runCommand };
}

/** One line for console / chat. Never contains secrets (only result URLs and disk paths). */
export function describeResult(label: string, err: ErrorCode | null, r?: CaptureResult): string {
  if (!r) return `${label}: failed (${err ?? 'capture_failed'})`;
  const parts: string[] = [];
  for (const [name, t] of Object.entries(r.targets)) {
    parts.push(t.ok ? `${name} ok${t.path ? ` ${t.path}` : t.url ? ` ${t.url}` : ''}` : `${name} failed (${t.error ?? 'target_failed'})`);
  }
  const size = r.bytes >= 1048576 ? `${(r.bytes / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(r.bytes / 1024))} KB`;
  const dims = r.width && r.height ? ` ${r.width}x${r.height}` : '';
  const warn = r.placeholder ? ' [placeholder frame]' : r.blank ? ' [blank frame]' : '';
  return `${label}: ${r.kind} ${size}${dims}${warn} -> ${parts.join(', ')}${err ? ` (error: ${err})` : ''}`;
}
