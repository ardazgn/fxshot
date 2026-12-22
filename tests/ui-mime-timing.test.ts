import { describe, it, expect } from 'vitest';
import { blobHonoursMime, pickVideoMime, resolveImageMime, supportedVideoMimes } from '../src/ui/mime';
import { frameIntervalMs, nextFrame } from '../src/ui/timing';

describe('mime pickers', () => {
  it('prefers vp9, then vp8, then plain webm', () => {
    expect(pickVideoMime(() => true)).toBe('video/webm;codecs=vp9');
    expect(pickVideoMime((m) => !m.includes('vp9'))).toBe('video/webm;codecs=vp8');
    expect(pickVideoMime((m) => m === 'video/webm')).toBe('video/webm');
    expect(pickVideoMime(() => false)).toBeNull();
  });
  it('treats a throwing isTypeSupported as unsupported', () => {
    expect(supportedVideoMimes(() => { throw new Error('x'); })).toEqual([]);
  });
  it('detects toBlob fallback to png', () => {
    expect(blobHonoursMime('image/webp', 'image/png')).toBe(false);
    expect(blobHonoursMime('image/webp', 'image/webp')).toBe(true);
    expect(blobHonoursMime('image/jpeg', 'IMAGE/JPEG; q=1')).toBe(true);
  });
  it('resolves image mime with png fallback', () => {
    expect(resolveImageMime('image/webp', ['image/png', 'image/webp'])).toBe('image/webp');
    expect(resolveImageMime('image/webp', ['image/png', 'image/jpeg'])).toBe('image/png');
    expect(resolveImageMime('image/webp', [])).toBe('image/png');
    expect(resolveImageMime('image/webp', ['image/jpeg'])).toBe('image/jpeg');
  });
});

describe('frame timer math', () => {
  it('interval', () => {
    expect(frameIntervalMs(30)).toBeCloseTo(33.333, 3);
    expect(frameIntervalMs(0)).toBe(1000);
  });
  it('is drift free: delay is relative to the original schedule', () => {
    // frame 1 due at 1000 + 33.33; we are 5ms late after frame 0 drew at 1005
    const n = nextFrame(1000, 1005, 30, 0);
    expect(n.index).toBe(1);
    expect(n.delayMs).toBeCloseTo(28.333, 2);
    expect(n.skipped).toBe(0);
  });
  it('never returns a negative delay', () => {
    const n = nextFrame(0, 40, 30, 0); // due 33.3, 6.7 late (< 1 frame)
    expect(n.index).toBe(1);
    expect(n.delayMs).toBe(0);
  });
  it('skips slots when more than a frame behind', () => {
    const n = nextFrame(0, 200, 30, 0); // 200ms => slot 6 current
    expect(n.index).toBe(7);
    expect(n.skipped).toBe(6);
    expect(n.delayMs).toBeCloseTo(7 * 33.333 - 200, 2);
  });
});
