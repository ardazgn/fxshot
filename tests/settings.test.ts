import { describe, expect, it } from 'vitest';
import { createSettings } from '../src/server/settings';
import type { SettingChange } from '../src/server/settings';
import { mergeConfig } from '../src/shared/config';
import { SETTINGS, checkSetting, overlay, parseSettingsSave, parseStoredSettings, raisesReplayLoad, readSettings } from '../src/shared/settings';
import { EN } from '../src/ui/i18n';

const ok = (path: string, v: unknown) => checkSetting(SETTINGS.get(path)!, v);

describe('setting values', () => {
  it('every listed setting exists in the config, passes its own check and has a label', () => {
    const values = readSettings(mergeConfig({}, () => '').config);
    expect(Object.keys(values).sort()).toEqual([...SETTINGS.keys()].sort());
    for (const [path, v] of Object.entries(values)) {
      expect(ok(path, v), path).toBe(v);
      expect(EN).toHaveProperty([`set.${path}`]);
    }
  });
  it('takes only the right type and range', () => {
    expect([10, 4, 31, 10.5, '10', null, NaN].map((v) => ok('replay.fps', v))).toEqual([10, ...Array(6).fill(undefined)]);
    expect([true, 1, 'true'].map((v) => ok('replay.enabled', v))).toEqual([true, undefined, undefined]);
    expect(['png', 'gif'].map((v) => ok('defaultImage.encoding', v))).toEqual(['png', undefined]);
    expect([0, 1024 ** 3, -1, 1024 ** 5].map((v) => ok('retention.maxTotalBytes', v))).toEqual([0, 1024 ** 3, undefined, undefined]);
  });
  it('a watermark text cannot read a convar', () => {
    expect(['  {server}\n| x ', 'convar:fxshot_webhook_reports', ' Convar:x', '   ', 'x'.repeat(201)].map((v) => ok('watermark.text', v))).toEqual(['{server} | x', undefined, undefined, undefined, undefined]);
    expect(parseStoredSettings('{"watermark.text":"convar:sv_licenseKey","replay.fps":10,"saveDir":"/"}')).toEqual({ 'replay.fps': 10 });
  });
  it('refuses the whole save when one thing is wrong; unreadable storage is ignored', () => {
    expect(parseSettingsSave({ set: { 'replay.fps': 10 }, dryRun: true })).toEqual({ set: { 'replay.fps': 10 }, dryRun: true });
    for (const bad of [null, {}, { set: [] }, { set: {} }, { set: { 'replay.fps': 10, x: 1 } }, { set: { 'replay.fps': 99 } }, { set: { 'replay.fps': 10 }, dryRun: 1 }]) expect(parseSettingsSave(bad)).toBeNull();
    for (const bad of [null, undefined, '', '{', '[]', '5', 'null']) expect(parseStoredSettings(bad)).toEqual({});
  });
  it('overlay leaves the input alone and survives odd sections', () => {
    const raw = { replay: { fps: 20, hud: false }, live: 'x' };
    expect(overlay(raw, { 'replay.fps': 10, 'live.maxFps': 30, maxClipSeconds: 5 })).toEqual({ replay: { fps: 10, hud: false }, live: { maxFps: 30 }, maxClipSeconds: 5 });
    expect(raw).toEqual({ replay: { fps: 20, hud: false }, live: 'x' });
  });
  it('knows which changes load the players', () => {
    const now = { 'replay.enabled': true, 'replay.fps': 20, 'replay.height': 540 };
    expect(raisesReplayLoad(now, { 'replay.fps': 30 })).toBe(true);
    expect(raisesReplayLoad(now, { 'replay.fps': 10 })).toBe(false);
    expect(raisesReplayLoad(now, { 'replay.enabled': false, 'replay.fps': 30 })).toBe(false);
    expect(raisesReplayLoad({ ...now, 'replay.enabled': false }, { 'replay.enabled': true })).toBe(true);
  });
});

function rig(raw: Record<string, unknown> = {}, stored: string | null = null) {
  let kvp = stored;
  const config = mergeConfig(raw, () => '').config;
  const seen: SettingChange[][] = [];
  const s = createSettings({ config, raw, getConvar: () => '', kvp: { get: () => kvp, set: (v) => (kvp = v) }, onChange: (c) => void seen.push(c) });
  return { s, config, seen, kvp: () => kvp };
}

describe('createSettings', () => {
  it('changes the live config in place and survives a restart', () => {
    const r = rig({ replay: { enabled: true, hud: false } });
    const { replay } = r.config; // what LiveHub and others hold on to
    r.s.save({ 'replay.fps': 10 });
    expect(replay).toMatchObject({ enabled: true, fps: 10, hud: false });
    expect(r.seen).toEqual([[{ path: 'replay.fps', from: 20, to: 10 }]]);
    expect(rig({ replay: { enabled: true } }, r.kvp()).config.replay.fps).toBe(10);
  });
  it('the value of the file is no override', () => {
    const r = rig({ replay: { fps: 15 } });
    r.s.save({ 'replay.fps': 10 });
    expect(r.s.info()).toMatchObject({ changed: ['replay.fps'], file: { 'replay.fps': 15 } });
    r.s.save({ 'replay.fps': 15 });
    expect(r.s.info().changed).toEqual([]);
    expect(r.kvp()).toBeNull();
    r.s.save({ 'replay.fps': 15 });
    expect(r.seen).toHaveLength(2); // nothing changed the third time
  });
  it('limits still hold each other, and give way again', () => {
    const r = rig();
    r.s.save({ 'defaultClip.duration': 60 });
    expect(r.config.defaultClip.duration).toBe(30); // maxClipSeconds
    r.s.save({ maxClipSeconds: 120 });
    expect(r.config.defaultClip.duration).toBe(60);
    r.s.save({ 'live.maxHeight': 360 });
    expect(r.config.live.height).toBe(360);
  });
  it('a preview changes nothing', () => {
    const r = rig();
    expect(r.s.preview({ 'retention.days': 1 }).retention.days).toBe(1);
    expect(r.config.retention.days).toBe(30);
    expect(r.kvp()).toBeNull();
  });
});
