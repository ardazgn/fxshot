import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG, mergeConfig } from '../src/shared/config';

const none = () => '';
const cv = (m: Record<string, string>) => (n: string) => m[n] ?? '';
/** `targets: {}` unless given, so the example targets do not warn about unset convars. */
const merge = (raw: Record<string, unknown>, c: (n: string) => string = none) => mergeConfig({ targets: {}, ...raw }, c);

describe('v0.2 config defaults', () => {
  it('match DESIGN 9.1', () => {
    const c = merge({}).config;
    expect(c.locale).toBe('en');
    expect(c.retention).toEqual({ days: 30, maxTotalBytes: 20 * 1024 ** 3, keepFlagged: true, warnTotalBytes: 10 * 1024 ** 3 });
    expect(c.signing).toEqual({ enabled: true });
    expect(c.thumbnails).toBe(true);
    expect(c.watermark).toEqual({ enabled: false, text: '{server} | {date} {time} | #{id} {name}', position: 'bottom-right', opacity: 0.7, size: 0.022 });
    expect(c.replay).toEqual({ enabled: false, seconds: 30, fps: 20, height: 540, bitrate: 0, keyframeSeconds: 1, maxAfterSeconds: 10, hud: true });
    expect(c.live).toMatchObject({ enabled: true, fps: 15, height: 480, bitrate: 900000, keyframeSeconds: 2, maxSessions: 4, maxMinutes: 15, bytesPerSecond: 262144, notifyPlayer: false });
    expect(c.panel).toMatchObject({ enabled: true, command: 'fxpanel', pageSize: 24, mediaBytesPerSecond: 4194304 });
    expect(c.report).toEqual({ enabled: false, command: 'report', targets: ['reports'], replaySeconds: 30, screenshot: true, cooldownSeconds: 120, flag: true });
    expect(c.commands).toMatchObject({ replay: 'fxreplay', verify: 'fxverify' });
    expect(c).toMatchObject({ ...DEFAULT_CONFIG, targets: {} });
  });
  it('the shipped config.json carries every new key and merges without warnings', () => {
    const raw = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
    for (const k of ['locale', 'retention', 'signing', 'thumbnails', 'watermark', 'replay', 'live', 'panel', 'report']) expect(raw).toHaveProperty(k);
    const r = mergeConfig(raw, cv({ fxshot_webhook_reports: 'https://discord.com/api/webhooks/1/x', fxshot_http_archive: 'https://example.com/up' }));
    expect(r.warnings).toEqual([]);
    expect(r.config.retention.maxTotalBytes).toBe(20 * 1024 ** 3);
  });
});

describe('v0.2 clamps', () => {
  it('replay', () => {
    const lo = merge({ replay: { seconds: 1, fps: 1, height: 10, maxAfterSeconds: -4, keyframeSeconds: 0 } });
    expect(lo.config.replay).toMatchObject({ seconds: 5, fps: 5, height: 240, maxAfterSeconds: 0, keyframeSeconds: 1 });
    const hi = merge({ replay: { seconds: 9999, fps: 99, height: 9999, maxAfterSeconds: 999 } });
    expect(hi.config.replay).toMatchObject({ seconds: 120, fps: 30, height: 1080, maxAfterSeconds: 30 });
    expect(hi.warnings.length).toBeGreaterThanOrEqual(4);
  });
  it('live', () => {
    const lo = merge({ live: { fps: 0, height: 1, bitrate: 1, maxSessions: -1, maxMinutes: 0, bytesPerSecond: 1 } }).config.live;
    expect(lo).toMatchObject({ fps: 1, height: 144, bitrate: 100_000, maxSessions: 0, maxMinutes: 1, bytesPerSecond: 32768 });
    const hi = merge({ live: { fps: 99, height: 9999, bitrate: 9e9, maxSessions: 999, maxMinutes: 9999, bytesPerSecond: 9e9 } }).config.live;
    expect(hi).toMatchObject({ fps: 60, height: 1080, bitrate: 4_000_000, maxSessions: 32, maxMinutes: 120, bytesPerSecond: 4194304 });
  });
  it('retention: days 0..3650, size strings', () => {
    expect(merge({ retention: { days: 0 } }).config.retention.days).toBe(0);
    expect(merge({ retention: { days: 99999 } }).config.retention.days).toBe(3650);
    expect(merge({ retention: { days: -3 } }).config.retention.days).toBe(0);
    expect(merge({ retention: { maxTotalBytes: '500mb' } }).config.retention.maxTotalBytes).toBe(500 * 1024 ** 2);
    expect(merge({ retention: { maxTotalBytes: 0 } }).config.retention.maxTotalBytes).toBe(0);
    expect(merge({ retention: { maxTotalBytes: 123456 } }).config.retention.maxTotalBytes).toBe(123456);
    const bad = merge({ retention: { maxTotalBytes: 'lots', keepFlagged: 'yes' } });
    expect(bad.config.retention).toMatchObject({ maxTotalBytes: 20 * 1024 ** 3, keepFlagged: true });
    expect(bad.warnings.length).toBe(2);
  });
  it('watermark: position, opacity, size, text length', () => {
    const w = merge({ watermark: { enabled: true, position: 'top-left', opacity: 5, size: 0.9, text: 'x'.repeat(300) } });
    expect(w.config.watermark).toMatchObject({ enabled: true, position: 'top-left', opacity: 1, size: 0.2 });
    expect(w.config.watermark.text.length).toBe(200);
    const bad = merge({ watermark: { position: 'middle', opacity: 'a', size: 0 } });
    expect(bad.config.watermark).toMatchObject({ position: 'bottom-right', opacity: 0.7, size: 0.005 });
    expect(bad.warnings.length).toBe(3);
    expect(merge({ watermark: { opacity: 0.35 } }).config.watermark.opacity).toBe(0.35);
  });
  it('locale and panel/report fields', () => {
    expect(merge({ locale: 'TR' }).config.locale).toBe('tr');
    const bad = merge({ locale: 'de' });
    expect(bad.config.locale).toBe('en');
    expect(bad.warnings.join()).toMatch(/locale/);
    expect(merge({ panel: { pageSize: 5000 } }).config.panel.pageSize).toBe(100);
    expect(merge({}).config.panel.accent).toBe('#228be6');
    expect(merge({ panel: { accent: '#FF8800' } }).config.panel.accent).toBe('#ff8800');
    const badAccent = merge({ panel: { accent: 'orange' } });
    expect(badAccent.config.panel.accent).toBe('#228be6');
    expect(badAccent.warnings.join()).toMatch(/panel.accent/);
    expect(merge({ report: { cooldownSeconds: -1, replaySeconds: 9999 } }).config.report).toMatchObject({ cooldownSeconds: 0, replaySeconds: 120 });
  });
  it('report.targets are checked against the configured targets when reports are enabled', () => {
    const r = merge({ report: { enabled: true, targets: ['reports', 'nope', 'disk'] }, targets: { reports: { type: 'discord', webhook: 'https://discord.com/api/webhooks/1/x' } } });
    expect(r.config.report.targets).toEqual(['reports', 'disk']);
    expect(r.warnings.join()).toMatch(/report.targets/);
    const bad = merge({ report: { targets: 'reports' } });
    expect(bad.config.report.targets).toEqual(['reports']);
    expect(bad.warnings.join()).toMatch(/report.targets/);
  });
});

describe('s3 target and discord overflow', () => {
  const s3 = { type: 's3', endpoint: 'https://acc.r2.cloudflarestorage.com/', bucket: 'my-bucket', accessKeyId: 'AK', secretAccessKey: 'SK' };
  it('applies defaults and normalises', () => {
    const t = merge({ targets: { r2: { ...s3, prefix: '/fxshot', publicBaseUrl: 'https://cdn.example.com/' } } }).config.targets.r2;
    expect(t).toEqual({
      type: 's3', endpoint: 'https://acc.r2.cloudflarestorage.com', region: 'auto', bucket: 'my-bucket', accessKeyId: 'AK', secretAccessKey: 'SK',
      prefix: 'fxshot/', publicBaseUrl: 'https://cdn.example.com', presignSeconds: 604800, maxBytes: 1073741824,
    });
  });
  it('clamps presignSeconds and maxBytes', () => {
    const t = merge({ targets: { r2: { ...s3, presignSeconds: 9e9, maxBytes: 9e12 } } }).config.targets.r2 as { presignSeconds: number; maxBytes: number };
    expect(t.presignSeconds).toBe(604800);
    expect(t.maxBytes).toBe(5368709120);
    expect((merge({ targets: { r2: { ...s3, presignSeconds: 0 } } }).config.targets.r2 as { presignSeconds: number }).presignSeconds).toBe(1);
  });
  it('is disabled with a warning when keys are empty (convar unset) and never leaks them', () => {
    const r = merge({ targets: { r2: { ...s3, accessKeyId: 'convar:fxshot_s3_key', secretAccessKey: 'convar:fxshot_s3_secret' } } });
    expect(r.config.targets.r2).toBeUndefined();
    expect(r.warnings.join()).toMatch(/r2/);
    const ok = merge({ targets: { r2: { ...s3, accessKeyId: 'convar:fxshot_s3_key', secretAccessKey: 'convar:fxshot_s3_secret' } } }, cv({ fxshot_s3_key: 'KEY', fxshot_s3_secret: 'SECRET' }));
    expect(ok.config.targets.r2).toMatchObject({ accessKeyId: 'KEY', secretAccessKey: 'SECRET' });
  });
  it('rejects bad endpoints and buckets', () => {
    expect(merge({ targets: { a: { ...s3, endpoint: 'ftp://x' } } }).config.targets.a).toBeUndefined();
    expect(merge({ targets: { a: { ...s3, endpoint: 'https://x.test/with/path' } } }).config.targets.a).toBeUndefined();
    expect(merge({ targets: { a: { ...s3, bucket: 'bad/bucket' } } }).config.targets.a).toBeUndefined();
    expect(merge({ targets: { a: { ...s3, prefix: '../x' } } }).config.targets.a).toMatchObject({ prefix: '' });
  });
  it('discord overflow must name an s3 target', () => {
    const d = { type: 'discord', webhook: 'https://discord.com/api/webhooks/1/x' };
    const ok = merge({ targets: { r2: s3, hook: { ...d, overflow: 'r2' } } });
    expect(ok.config.targets.hook).toMatchObject({ overflow: 'r2' });
    expect(ok.warnings).toEqual([]);
    const bad = merge({ targets: { r2: s3, other: { type: 'http', url: 'https://x.test' }, hook: { ...d, overflow: 'other' }, hook2: { ...d, overflow: 'nope' }, hook3: { ...d, overflow: 5 } } });
    for (const n of ['hook', 'hook2', 'hook3']) expect((bad.config.targets[n] as { overflow?: string }).overflow).toBeUndefined();
    expect(bad.warnings.length).toBe(3);
  });
});
