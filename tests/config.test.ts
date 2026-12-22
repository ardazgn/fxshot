import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_CONFIG, mergeConfig, limitsFromConfig } from '../src/shared/config';

const none = () => '';
const cv = (m: Record<string, string>) => (n: string) => m[n] ?? '';

describe('mergeConfig', () => {
  it('undefined gives defaults, example targets disabled when convars empty', () => {
    const { config, warnings } = mergeConfig(undefined, none);
    expect({ ...config, targets: {} }).toEqual({ ...DEFAULT_CONFIG, targets: {} });
    expect(config.targets).toEqual({});
    expect(warnings.some((w) => w.includes('reports'))).toBe(true);
    expect(warnings.some((w) => w.includes('archive'))).toBe(true);
  });
  it('shipped config.json merges cleanly with convars set', () => {
    const raw = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
    const { config, warnings } = mergeConfig(raw, cv({ fxshot_webhook_reports: 'https://discord.com/api/webhooks/1/x', fxshot_http_archive: 'https://example.com/up' }));
    expect(warnings).toEqual([]);
    expect(config.targets.reports).toEqual({ type: 'discord', webhook: 'https://discord.com/api/webhooks/1/x', maxBytes: 20971520 });
    expect(config.targets.archive).toMatchObject({ type: 'http', url: 'https://example.com/up', field: 'file', headers: {} });
    expect(config.maxClipSeconds).toBe(30);
    expect(config.upload).toEqual(DEFAULT_CONFIG.upload);
  });
  it('non-object raw warns', () => {
    const { config, warnings } = mergeConfig('x', none);
    expect(config.saveDir).toBe('captures');
    expect(warnings[0]).toMatch(/not an object/);
  });
  it('deep merges partial sections', () => {
    const { config } = mergeConfig({ rateLimit: { imagesPerMinute: 10 }, defaultClip: { fps: 24 } }, none);
    expect(config.rateLimit).toEqual({ imagesPerMinute: 10, clipsPerMinute: 2, maxPendingGlobal: 32 });
    expect(config.defaultClip).toEqual({ duration: 10, fps: 24, height: 1080, maxBytes: 'auto', quality: 0.75 });
  });
  it('defaultClip.quality and defaultImage.quality accept presets', () => {
    const r = mergeConfig({ defaultClip: { quality: 'max' }, defaultImage: { quality: 'low' } }, none);
    expect(r.config.defaultClip.quality).toBe(1);
    expect(r.config.defaultImage.quality).toBe(0.6);
    const bad = mergeConfig({ defaultClip: { quality: 'ultra' } }, none);
    expect(bad.config.defaultClip.quality).toBe(0.75);
    expect(bad.warnings.join('\n')).toMatch(/defaultClip.quality/);
  });
  it('defaultImage: png by default, validates encoding and quality', () => {
    expect(mergeConfig({}, none).config.defaultImage).toEqual({ encoding: 'png', quality: 0.92 });
    expect(mergeConfig({ defaultImage: { encoding: 'WEBP', quality: 0.97 } }, none).config.defaultImage).toEqual({ encoding: 'webp', quality: 0.97 });
    const bad = mergeConfig({ defaultImage: { encoding: 'gif', quality: 5 } }, none);
    expect(bad.config.defaultImage).toEqual({ encoding: 'png', quality: 1 });
    expect(bad.warnings.join('\n')).toMatch(/defaultImage.encoding/);
  });
  it('clamps numbers and warns', () => {
    const { config, warnings } = mergeConfig({ maxClipSeconds: 9999, maxFps: 1000, requestTimeoutSeconds: 0, rateLimit: { imagesPerMinute: -5 } }, none);
    expect(config.maxClipSeconds).toBe(600);
    expect(config.maxFps).toBe(60);
    expect(config.requestTimeoutSeconds).toBe(5);
    expect(config.rateLimit.imagesPerMinute).toBe(1);
    expect(warnings.filter((w) => /adjusted/.test(w)).length).toBeGreaterThanOrEqual(4);
  });
  it('wrong types fall back with warnings', () => {
    const { config, warnings } = mergeConfig({ maxFps: 'fast', saveDir: 5, commands: { enabled: 'yes', screenshot: 'bad name!' }, upload: { mode: 'weird' } }, none);
    expect(config.maxFps).toBe(60);
    expect(config.saveDir).toBe('captures');
    expect(config.commands.enabled).toBe(true);
    expect(config.commands.screenshot).toBe('fxshot');
    expect(config.upload.mode).toBe('auto');
    expect(warnings.length).toBeGreaterThanOrEqual(5);
  });
  it('null numbers fall back', () => {
    expect(mergeConfig({ maxFps: null }, none).config.maxFps).toBe(60);
  });
  it('defaultClip is bounded by global limits', () => {
    const { config } = mergeConfig({ maxClipSeconds: 5, defaultClip: { duration: 20, maxBytes: 5000000 }, maxVideoHeight: 480, maxVideoBytes: 1000000 }, none);
    expect(config.defaultClip.duration).toBe(5);
    expect(config.defaultClip.height).toBeLessThanOrEqual(480);
    expect(config.defaultClip.maxBytes).toBeLessThanOrEqual(1000000);
  });
  it('resolves convars in strings and headers', () => {
    const { config } = mergeConfig(
      { saveDir: 'convar:dir', targets: { a: { type: 'http', url: 'convar:u', headers: { Authorization: 'convar:tok' } } } },
      cv({ dir: 'caps2', u: 'https://x.test/up', tok: 'Bearer 1' }),
    );
    expect(config.saveDir).toBe('caps2');
    expect(config.targets.a).toMatchObject({ url: 'https://x.test/up', headers: { Authorization: 'Bearer 1' } });
  });
  it('unset convar for a plain string falls back to default with a warning', () => {
    const { config, warnings } = mergeConfig({ saveDir: 'convar:nothing' }, none);
    expect(config.saveDir).toBe('captures');
    expect(warnings.some((w) => w.startsWith('saveDir'))).toBe(true);
  });
  it('user targets replace example targets', () => {
    const { config, warnings } = mergeConfig({ targets: { mine: { type: 'discord', webhook: 'https://discord.com/api/webhooks/1/x' } } }, none);
    expect(Object.keys(config.targets)).toEqual(['mine']);
    expect(config.targets.mine).toMatchObject({ maxBytes: 20971520 });
    expect(warnings).toEqual([]);
  });
  it('drops invalid targets with warnings, never leaking secrets', () => {
    const { config, warnings } = mergeConfig(
      {
        targets: {
          d1: { type: 'discord' },
          d2: { type: 'discord', webhook: 'http://insecure.example/secret-token' },
          h1: { type: 'http' },
          h2: { type: 'http', url: 'ftp://x/secret-token' },
          z: { type: 'sftp' },
          n: 5,
          disk: { type: 'http', url: 'https://x' },
          'bad name': { type: 'http', url: 'https://x' },
          ok: { type: 'http', url: 'https://ok.test', headers: { a: 'b', c: 1 } },
        },
      },
      none,
    );
    expect(Object.keys(config.targets)).toEqual(['ok']);
    expect((config.targets.ok as { headers: Record<string, string> }).headers).toEqual({ a: 'b' });
    expect(warnings.length).toBeGreaterThanOrEqual(8);
    expect(warnings.join('\n')).not.toContain('secret-token');
  });
  it('http target defaults', () => {
    const { config } = mergeConfig({ targets: { h: { type: 'http', url: 'https://x.test' } } }, none);
    expect(config.targets.h).toEqual({ type: 'http', url: 'https://x.test', field: 'file', headers: {}, maxBytes: 52428800 });
  });
  it('limitsFromConfig', () => {
    expect(limitsFromConfig(mergeConfig({}, none).config)).toEqual({
      maxClipSeconds: 30, maxFps: 60, maxVideoHeight: 1080, maxVideoBytes: 52428800,
      defaultDuration: 10, defaultFps: 30, defaultHeight: 1080, defaultQuality: 0.75,
    });
  });
  it('limitsFromConfig carries a numeric defaultClip.maxBytes', () => {
    const l = limitsFromConfig(mergeConfig({ defaultClip: { maxBytes: 1000000 } }, none).config);
    expect(l.defaultMaxBytes).toBe(1000000);
  });
  it('defaultClip.maxBytes: "auto" is the default; numbers and "auto" strings are accepted', () => {
    expect(DEFAULT_CONFIG.defaultClip.maxBytes).toBe('auto');
    expect(mergeConfig({}, none).config.defaultClip.maxBytes).toBe('auto');
    expect(mergeConfig({ defaultClip: { maxBytes: 'auto' } }, none).config.defaultClip.maxBytes).toBe('auto');
    expect(mergeConfig({ defaultClip: { maxBytes: ' AUTO ' } }, none).config.defaultClip.maxBytes).toBe('auto');
    expect(mergeConfig({ defaultClip: { maxBytes: 5000000 } }, none).config.defaultClip.maxBytes).toBe(5000000);
    const bad = mergeConfig({ defaultClip: { maxBytes: 'lots' } }, none);
    expect(bad.config.defaultClip.maxBytes).toBe(18874368);
    expect(bad.warnings.join('\n')).toMatch(/defaultClip.maxBytes/);
  });
  it('maxClipSeconds clamps up to 600, maxVideoBytes up to 1 GiB', () => {
    const a = mergeConfig({ maxClipSeconds: 600, maxVideoBytes: 1073741824 }, none);
    expect(a.config.maxClipSeconds).toBe(600);
    expect(a.config.maxVideoBytes).toBe(1073741824);
    const b = mergeConfig({ maxClipSeconds: 9999, maxVideoBytes: 5e9 }, none);
    expect(b.config.maxClipSeconds).toBe(600);
    expect(b.config.maxVideoBytes).toBe(1073741824);
    expect(mergeConfig({}, none).config.maxClipSeconds).toBe(30);
  });
  it('config.json ships "auto"', () => {
    const raw = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
    expect(raw.defaultClip.maxBytes).toBe('auto');
  });
});
