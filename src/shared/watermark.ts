// Server side watermark / client settings resolution (DESIGN 9.1, 9.5). Pure.
import type { Config } from './config';
import { isWatermarkSpec } from './options';
import type { ClientSettings, ReplaySettings, WatermarkSpec } from './protocol';

export interface WatermarkContext {
  /** convar sv_projectName or sv_hostname, already stripped of ^colour codes by the caller or here */
  server: string;
  playerId?: string | number;
  playerName?: string;
}

const MAX_TEXT = 200;

/** Removes FiveM ^0-^9 colour codes. */
export function stripColorCodes(s: string): string {
  return String(s).replace(/\^[0-9a-zA-Z*_=~]/g, '');
}

/** Removes control characters and brace pairs that could fake a placeholder. */
function cleanValue(s: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const t = Array.from(stripColorCodes(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[{}]/g, '')).slice(0, max).join('').trim();
  return t;
}

/** Fills `{server}`, `{id}` and `{name}`; `{date}` and `{time}` are left for the NUI. */
export function fillTemplate(template: string, ctx: WatermarkContext): string {
  const values: Record<string, string> = {
    server: cleanValue(ctx.server, 64),
    id: ctx.playerId === undefined ? '' : cleanValue(String(ctx.playerId), 8),
    name: ctx.playerName === undefined ? '' : cleanValue(ctx.playerName, 32),
  };
  const filled = template.replace(/\{(server|id|name)\}/g, (_m, k: string) => values[k] ?? '');
  // An empty value must not leave a dangling separator ("| 2026-12-16 ..." when there is no server name).
  const tidy = filled
    .replace(/#(?=\s|$)/g, '') // '#{id}' with no id
    .replace(/\s+/g, ' ')
    .replace(/([|•·\-–—])(\s*[|•·\-–—])+/g, '$1')
    .replace(/^[\s|•·\-–—]+|[\s|•·\-–—]+$/g, '')
    .trim();
  return Array.from(tidy).slice(0, MAX_TEXT).join('');
}

function specFrom(config: Config, text: string, ctx: WatermarkContext): WatermarkSpec | undefined {
  const filled = fillTemplate(text, ctx);
  if (filled === '') return undefined;
  const spec: WatermarkSpec = { text: filled, position: config.watermark.position, opacity: config.watermark.opacity, size: config.watermark.size };
  return isWatermarkSpec(spec) ? spec : undefined;
}

/**
 * Per request `watermark: false | true | "template" | <spec>` (9.1). Missing = `config.watermark.enabled`.
 * `true` uses the configured template even when the watermark is not enabled globally.
 */
export function resolveWatermark(config: Config, requested: unknown, ctx: WatermarkContext): WatermarkSpec | undefined {
  if (requested === false) return undefined;
  if (typeof requested === 'string' && requested.trim() !== '') return specFrom(config, requested, ctx);
  if (requested === true) return specFrom(config, config.watermark.text, ctx);
  if (isWatermarkSpec(requested)) return { ...requested, text: fillTemplate(requested.text, ctx) || requested.text };
  if (config.watermark.enabled) return specFrom(config, config.watermark.text, ctx);
  return undefined;
}

export function replaySettings(config: Config): ReplaySettings | null {
  const r = config.replay;
  if (!r.enabled) return null;
  return { seconds: r.seconds, fps: r.fps, height: r.height, bitrate: r.bitrate, keyframeSeconds: r.keyframeSeconds, maxAfterSeconds: r.maxAfterSeconds, hud: r.hud };
}

/** `fxshot:cfg` payload for one player (DESIGN 9.1). */
export function buildClientSettings(config: Config, ctx: WatermarkContext): ClientSettings {
  return {
    replay: replaySettings(config),
    watermark: config.watermark.enabled ? specFrom(config, config.watermark.text, ctx) ?? null : null,
    locale: config.locale,
  };
}
