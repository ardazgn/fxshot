import { describe, it, expect } from 'vitest';
import { applyImageDefaults, normalizeImageOptions, normalizeVideoOptions, encodingToMime, mimeToExt, parseImageQuality, parseVideoQuality, snapFps, videoQualityFactor, type Limits } from '../src/shared/options';

const limits: Limits = {
  maxClipSeconds: 30, maxFps: 60, maxVideoHeight: 1080, maxVideoBytes: 50_000_000,
  defaultDuration: 10, defaultFps: 30, defaultHeight: 720, defaultMaxBytes: 18_000_000,
};

describe('normalizeImageOptions', () => {
  it('defaults', () => {
    expect(normalizeImageOptions(undefined)).toEqual({ encoding: 'jpg', quality: 0.92, hud: true });
    expect(normalizeImageOptions(null)).toEqual({ encoding: 'jpg', quality: 0.92, hud: true });
    expect(normalizeImageOptions('x')).toEqual({ encoding: 'jpg', quality: 0.92, hud: true });
    expect(normalizeImageOptions([])).toEqual({ encoding: 'jpg', quality: 0.92, hud: true });
  });
  it('encodings', () => {
    expect(normalizeImageOptions({ encoding: 'jpeg' }).encoding).toBe('jpg');
    expect(normalizeImageOptions({ encoding: 'JPG' }).encoding).toBe('jpg');
    expect(normalizeImageOptions({ encoding: 'png' }).encoding).toBe('png');
    expect(normalizeImageOptions({ encoding: ' WebP ' }).encoding).toBe('webp');
    expect(normalizeImageOptions({ encoding: 'gif' }).encoding).toBe('jpg');
    expect(normalizeImageOptions({ encoding: 5 }).encoding).toBe('jpg');
  });
  it('quality clamp and NaN', () => {
    expect(normalizeImageOptions({ quality: 0.5 }).quality).toBe(0.5);
    expect(normalizeImageOptions({ quality: 5 }).quality).toBe(1);
    expect(normalizeImageOptions({ quality: -1 }).quality).toBe(0);
    expect(normalizeImageOptions({ quality: NaN }).quality).toBe(0.92);
    expect(normalizeImageOptions({ quality: Infinity }).quality).toBe(0.92);
    expect(normalizeImageOptions({ quality: '0.5' }).quality).toBe(0.92);
  });
  it('dimensions are positive ints', () => {
    const o = normalizeImageOptions({ width: 640.9, height: 0, maxWidth: -3, maxHeight: 480, scale: 2 });
    expect(o.width).toBe(640);
    expect(o.height).toBeUndefined();
    expect(o.maxWidth).toBeUndefined();
    expect(o.maxHeight).toBe(480);
    expect(o.scale).toBe(1);
    expect(normalizeImageOptions({ scale: 0.001 }).scale).toBe(0.05);
    expect(normalizeImageOptions({ width: 1e9 }).width).toBe(16384);
    expect(normalizeImageOptions({ width: '10' }).width).toBeUndefined();
  });
  it('crop', () => {
    expect(normalizeImageOptions({ crop: { x: 1, y: 2, w: 3, h: 4 } }).crop).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(normalizeImageOptions({ crop: { x: -1, y: 2, w: 3, h: 4 } }).crop).toBeUndefined();
    expect(normalizeImageOptions({ crop: { x: 1, y: 2, w: 0, h: 4 } }).crop).toBeUndefined();
    expect(normalizeImageOptions({ crop: { x: 1, y: 2, w: 3 } }).crop).toBeUndefined();
    expect(normalizeImageOptions({ crop: 5 }).crop).toBeUndefined();
  });
  it('hud and headers; unknown keys dropped', () => {
    expect(normalizeImageOptions({ hud: false }).hud).toBe(false);
    expect(normalizeImageOptions({ hud: 'no' }).hud).toBe(true);
    const o = normalizeImageOptions({ headers: { a: 'b', c: 5, d: null }, evil: 1, target: 'x' });
    expect(o.headers).toEqual({ a: 'b' });
    expect('evil' in o).toBe(false);
    expect('target' in o).toBe(false);
    expect(normalizeImageOptions({ headers: 'x' }).headers).toBeUndefined();
  });
});

describe('normalizeVideoOptions', () => {
  it('defaults from limits', () => {
    expect(normalizeVideoOptions(undefined, limits)).toEqual({ duration: 10, fps: 30, height: 720, quality: 0.75, hud: true, maxBytes: 18_000_000 });
  });
  it('duration clamp', () => {
    expect(normalizeVideoOptions({ duration: 100 }, limits).duration).toBe(30);
    expect(normalizeVideoOptions({ duration: 0 }, limits).duration).toBe(1);
    expect(normalizeVideoOptions({ duration: NaN }, limits).duration).toBe(10);
    expect(normalizeVideoOptions({ duration: 2.5 }, limits).duration).toBe(2.5);
  });
  it('fps snaps to nearest and respects maxFps', () => {
    expect(normalizeVideoOptions({ fps: 28 }, limits).fps).toBe(30);
    expect(normalizeVideoOptions({ fps: 1 }, limits).fps).toBe(15);
    expect(normalizeVideoOptions({ fps: 200 }, limits).fps).toBe(60);
    expect(normalizeVideoOptions({ fps: 60 }, { ...limits, maxFps: 30 }).fps).toBe(30);
    expect(normalizeVideoOptions({ fps: 60 }, { ...limits, maxFps: 20 }).fps).toBe(15);
    expect(normalizeVideoOptions({ fps: 60 }, { ...limits, maxFps: 5 }).fps).toBe(15);
    expect(snapFps(20, 60)).toBe(24);
  });
  it('height / width', () => {
    expect(normalizeVideoOptions({ height: 4000 }, limits).height).toBe(1080);
    expect(normalizeVideoOptions({ height: 480 }, limits).height).toBe(480);
    expect(normalizeVideoOptions({ height: -5 }, limits).height).toBe(720);
    expect(normalizeVideoOptions({ width: 1280.7 }, limits).width).toBe(1280);
    expect(normalizeVideoOptions({}, limits).width).toBeUndefined();
  });
  it('bitrate and maxBytes', () => {
    expect(normalizeVideoOptions({ bitrate: 10 }, limits).bitrate).toBe(250_000);
    expect(normalizeVideoOptions({ bitrate: 1e9 }, limits).bitrate).toBe(20_000_000);
    expect(normalizeVideoOptions({ bitrate: 3_000_000 }, limits).bitrate).toBe(3_000_000);
    expect(normalizeVideoOptions({}, limits).bitrate).toBeUndefined();
    expect(normalizeVideoOptions({ maxBytes: 1e12 }, limits).maxBytes).toBe(50_000_000);
    expect(normalizeVideoOptions({ maxBytes: 1000 }, limits).maxBytes).toBe(1000);
    const noDef: Limits = { ...limits };
    delete noDef.defaultMaxBytes;
    expect(normalizeVideoOptions({}, noDef).maxBytes).toBeUndefined();
  });
  it('drops unknown keys, hud', () => {
    const o = normalizeVideoOptions({ foo: 1, hud: false }, limits);
    expect('foo' in o).toBe(false);
    expect(o.hud).toBe(false);
  });
});

describe('mime helpers', () => {
  it('encodingToMime', () => {
    expect(encodingToMime('jpg')).toBe('image/jpeg');
    expect(encodingToMime('png')).toBe('image/png');
    expect(encodingToMime('webp')).toBe('image/webp');
  });
  it('mimeToExt', () => {
    expect(mimeToExt('image/jpeg')).toBe('jpg');
    expect(mimeToExt('image/jpg')).toBe('jpg');
    expect(mimeToExt('image/png')).toBe('png');
    expect(mimeToExt('image/webp')).toBe('webp');
    expect(mimeToExt('video/webm;codecs=vp9')).toBe('webm');
    expect(mimeToExt('video/mp4')).toBe('mp4');
    expect(mimeToExt('text/plain')).toBe('bin');
  });
});

describe('quality presets', () => {
  it('parses image quality presets and numbers', () => {
    expect(parseImageQuality('low')).toBe(0.6);
    expect(parseImageQuality(' HIGH ')).toBe(0.92);
    expect(parseImageQuality('max')).toBe(1);
    expect(parseImageQuality(0.5)).toBe(0.5);
    expect(parseImageQuality(7)).toBe(1);
    expect(parseImageQuality('best')).toBeUndefined();
    expect(parseImageQuality(undefined)).toBeUndefined();
  });
  it('parses video quality presets and numbers', () => {
    expect(parseVideoQuality('low')).toBe(0.25);
    expect(parseVideoQuality('medium')).toBe(0.5);
    expect(parseVideoQuality('high')).toBe(0.75);
    expect(parseVideoQuality('max')).toBe(1);
    expect(parseVideoQuality(-1)).toBe(0);
    expect(parseVideoQuality('x')).toBeUndefined();
  });
  it('videoQualityFactor: high = 1x, max = 1.6x, monotonic', () => {
    expect(videoQualityFactor(0.75)).toBeCloseTo(1);
    expect(videoQualityFactor(1)).toBeCloseTo(1.6);
    expect(videoQualityFactor(0.25)).toBeCloseTo(0.4);
    expect(videoQualityFactor(0)).toBeCloseTo(0.25);
    let prev = 0;
    for (let q = 0; q <= 1.0001; q += 0.05) {
      const f = videoQualityFactor(q);
      expect(f).toBeGreaterThan(prev);
      prev = f;
    }
    expect(videoQualityFactor(NaN)).toBeCloseTo(1);
  });
  it('normalizeImageOptions accepts presets', () => {
    expect(normalizeImageOptions({ quality: 'medium' }).quality).toBe(0.8);
    expect(normalizeImageOptions({}).quality).toBe(0.92);
  });
  it('normalizeVideoOptions: quality from options, then limits, then high', () => {
    const lim = { maxClipSeconds: 30, maxFps: 60, maxVideoHeight: 1080, maxVideoBytes: 5e7, defaultDuration: 10, defaultFps: 30, defaultHeight: 720 };
    expect(normalizeVideoOptions({ quality: 'max' }, lim).quality).toBe(1);
    expect(normalizeVideoOptions({}, { ...lim, defaultQuality: 0.5 }).quality).toBe(0.5);
    expect(normalizeVideoOptions({}, lim).quality).toBe(0.75);
  });
  it('applyImageDefaults: encoding wins, quality alone means lossy (png for max), else config', () => {
    const def = { encoding: 'png' as const, quality: 0.92 };
    expect(applyImageDefaults({ encoding: 'webp', quality: 'low' }, def)).toMatchObject({ encoding: 'webp', quality: 'low' });
    expect(applyImageDefaults({ encoding: 'jpg' }, def)).toMatchObject({ encoding: 'jpg', quality: 0.92 });
    expect(applyImageDefaults({ quality: 'medium' }, def)).toMatchObject({ encoding: 'jpg', quality: 'medium' });
    expect(applyImageDefaults({ quality: 'max' }, def)).toMatchObject({ encoding: 'png' });
    expect(applyImageDefaults({}, def)).toMatchObject({ encoding: 'png', quality: 0.92 });
  });
});

