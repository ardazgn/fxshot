import { describe, expect, it } from 'vitest';
import { mergeConfig } from '../src/shared/config';
import { isWatermarkSpec } from '../src/shared/options';
import { buildClientSettings, fillTemplate, replaySettings, resolveWatermark, stripColorCodes } from '../src/shared/watermark';
import { PNG, flush, makeHarness } from './server-harness';
import { createApi } from '../src/server/api';
import * as nodePath from 'node:path';

const cfg = (over: Record<string, unknown> = {}) => mergeConfig({ targets: {}, ...over }, () => '').config;
const ctx = { server: '^1My ^7Server', playerId: 12, playerName: 'Arda' };

describe('stripColorCodes / fillTemplate', () => {
  it('strips ^n colour codes', () => {
    expect(stripColorCodes('^1My ^7Server^*')).toBe('My Server');
    expect(stripColorCodes('no codes')).toBe('no codes');
  });
  it('resolves server, id and name; keeps {date} and {time} for the NUI', () => {
    expect(fillTemplate('{server} | {date} {time} | #{id} {name}', ctx)).toBe('My Server | {date} {time} | #12 Arda');
  });
  it('player names cannot inject placeholders or control characters', () => {
    const t = fillTemplate('{name}', { ...ctx, playerName: '{server}\n\tEvil^1{id}' });
    expect(t).toBe('server Evilid'); // braces are dropped, nothing is substituted twice
    expect(fillTemplate('{id}', { server: '', playerId: undefined })).toBe('');
  });
  it('limits the text to 200 characters', () => {
    expect(fillTemplate('x'.repeat(500), ctx)).toHaveLength(200);
  });
});

describe('resolveWatermark (per request override)', () => {
  const on = cfg({ watermark: { enabled: true, position: 'top-left', opacity: 0.5, size: 0.03 } });
  const off = cfg();

  it('missing follows config.watermark.enabled', () => {
    expect(resolveWatermark(off, undefined, ctx)).toBeUndefined();
    expect(resolveWatermark(on, undefined, ctx)).toEqual({ text: 'My Server | {date} {time} | #12 Arda', position: 'top-left', opacity: 0.5, size: 0.03 });
  });
  it('false switches it off, true switches it on with the configured template', () => {
    expect(resolveWatermark(on, false, ctx)).toBeUndefined();
    expect(resolveWatermark(off, true, ctx)?.text).toBe('My Server | {date} {time} | #12 Arda');
    expect(resolveWatermark(off, true, ctx)).toMatchObject({ position: 'bottom-right', opacity: 0.7, size: 0.022 });
  });
  it('a string is a custom template with the same placeholders', () => {
    expect(resolveWatermark(off, 'Case {id}: {name} @ {time}', ctx)?.text).toBe('Case 12: Arda @ {time}');
    expect(resolveWatermark(on, '  ', ctx)?.text).toBe('My Server | {date} {time} | #12 Arda');
    expect(resolveWatermark(off, '{name}', { server: '' })).toBeUndefined(); // empty text -> none
  });
  it('a ready spec is accepted, garbage ignored', () => {
    const spec = { text: 'hi {name}', position: 'top-right', opacity: 0.2, size: 0.05 };
    expect(resolveWatermark(off, spec, ctx)).toEqual({ ...spec, text: 'hi Arda' });
    expect(resolveWatermark(off, { text: 5 }, ctx)).toBeUndefined();
    expect(resolveWatermark(off, 7, ctx)).toBeUndefined();
    expect(resolveWatermark(on, null, ctx)).toBeDefined(); // null = not given
  });
  it('always produces a valid spec', () => {
    for (const r of [resolveWatermark(on, undefined, ctx), resolveWatermark(off, true, ctx), resolveWatermark(off, 'x', ctx)]) expect(isWatermarkSpec(r)).toBe(true);
  });
});

describe('client settings (fxshot:cfg)', () => {
  it('replay is null unless enabled, then carries every field', () => {
    expect(replaySettings(cfg())).toBeNull();
    expect(replaySettings(cfg({ replay: { enabled: true, seconds: 45, hud: false } }))).toEqual({
      seconds: 45, fps: 20, height: 540, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 10, hud: false,
    });
  });
  it('per player watermark text and locale', () => {
    const c = cfg({ locale: 'tr', watermark: { enabled: true } });
    expect(buildClientSettings(c, ctx)).toEqual({
      replay: null,
      watermark: { text: 'My Server | {date} {time} | #12 Arda', position: 'bottom-right', opacity: 0.7, size: 0.022 },
      locale: 'tr',
    });
    expect(buildClientSettings(cfg(), ctx)).toEqual({ replay: null, watermark: null, locale: 'en' });
    const other = buildClientSettings(c, { server: 'S', playerId: 3, playerName: 'Bob' });
    expect(other.watermark!.text).toContain('#3 Bob');
  });
});

describe('watermark in requests', () => {
  const opts = (h: ReturnType<typeof makeHarness>, i = 0) => h.sent[i]!.payload.opts as { watermark?: { text: string } };

  it('image, video and replay requests get the resolved spec; false/true/template override', () => {
    const h = makeHarness({}, { replay: { enabled: true }, watermark: { enabled: true } });
    h.online.add('4');
    h.online.add('5');
    h.manager.request({ player: 1, kind: 'image' }, () => {});
    h.manager.request({ player: 2, kind: 'video' }, () => {});
    h.manager.request({ player: 3, kind: 'replay' }, () => {});
    h.manager.request({ player: 4, kind: 'image', options: { watermark: false } }, () => {});
    h.manager.request({ player: 5, kind: 'video', options: { watermark: 'Case: {name} #{id}' } }, () => {});
    expect(opts(h, 0).watermark?.text).toBe('Test Server | {date} {time} | #1 Player1');
    expect(opts(h, 1).watermark?.text).toBe('Test Server | {date} {time} | #2 Player2');
    expect(opts(h, 2).watermark?.text).toBe('Test Server | {date} {time} | #3 Player3');
    expect(opts(h, 3).watermark).toBeUndefined();
    expect(opts(h, 4).watermark?.text).toBe('Case: Player5 #5');
  });

  it('off by default; true turns it on', () => {
    const h = makeHarness();
    h.manager.request({ player: 1, kind: 'image' }, () => {});
    h.manager.request({ player: 2, kind: 'image', options: { watermark: true } }, () => {});
    expect(opts(h, 0).watermark).toBeUndefined();
    expect(opts(h, 1).watermark?.text).toBe('Test Server | {date} {time} | #2 Player2');
  });

  it('the compat requestClientScreenshot respects config.watermark.enabled', () => {
    const root = nodePath.resolve('/srv/res/captures');
    for (const [enabled, expected] of [[true, true], [false, false]] as const) {
      const h = makeHarness({}, { watermark: { enabled } });
      const api = createApi({ manager: h.manager, config: h.config, compatRoot: root, log: { info() {}, warn() {}, error() {} } });
      api.requestClientScreenshot(1, { encoding: 'png' }, () => {});
      expect(opts(h).watermark !== undefined).toBe(expected);
    }
  });

  it('a caller cannot smuggle a spec of its own shape for another player: placeholders are filled from the real player', () => {
    const h = makeHarness({}, {});
    h.manager.request({ player: 1, kind: 'image', options: { watermark: { text: '{name} {id}', position: 'top-left', opacity: 1, size: 0.1 } } }, () => {});
    expect(opts(h).watermark?.text).toBe('Player1 1');
    void flush;
  });
});

describe('fillTemplate separators', () => {
  it('drops separators and markers left by empty values', () => {
    expect(fillTemplate('{server} | {date} {time} | #{id} {name}', { server: '', playerId: 1, playerName: 'P1' })).toBe('{date} {time} | #1 P1');
    expect(fillTemplate('{server} | {date} {time}', { server: 'My-RP' })).toBe('My-RP | {date} {time}');
    expect(fillTemplate('{server} | {date} | #{id} {name}', { server: '' })).toBe('{date}');
  });
});
