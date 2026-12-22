import { describe, it, expect } from 'vitest';
import { autoFileName, sanitizeSegment } from '../src/shared/names';

describe('names', () => {
  it('autoFileName matches the contract example', () => {
    const d = new Date(2026, 11, 15, 21, 4, 5); // local time
    expect(autoFileName(d, 12, 'shot', 'png', 'ab12cd')).toBe('2026-12-15_21-04-05_p12_shot_ab12cd.png');
  });
  it('maps image/video and clip', () => {
    const d = new Date(2026, 0, 2, 3, 4, 5);
    expect(autoFileName(d, '7', 'image', '.JPG', 'x')).toBe('2026-01-02_03-04-05_p7_shot_x.jpg');
    expect(autoFileName(d, '7', 'video', 'webm', 'x')).toBe('2026-01-02_03-04-05_p7_clip_x.webm');
    expect(autoFileName(d, '7', 'clip', 'webm', 'x')).toContain('_clip_');
  });
  it('sanitizes dangerous ids and ext', () => {
    const d = new Date(0);
    const n = autoFileName(d, '../../x', 'shot', 'p/ng', 'a b');
    expect(n).not.toMatch(/[\\/ ]/);
    expect(n.endsWith('.png')).toBe(true);
    expect(autoFileName(d, 1, 'shot', '!!!', 'i').endsWith('.bin')).toBe(true);
  });
  it('sanitizeSegment', () => {
    expect(sanitizeSegment('abc-1_2.x')).toBe('abc-1_2.x');
    expect(sanitizeSegment('a/b\\c')).toBe('a_b_c');
    expect(sanitizeSegment('..hidden')).toBe('hidden');
    expect(sanitizeSegment('...')).toBe('_');
    expect(sanitizeSegment('')).toBe('_');
    expect(sanitizeSegment(undefined)).toBe('_');
    expect(sanitizeSegment('x'.repeat(200)).length).toBe(64);
    expect(sanitizeSegment(42)).toBe('42');
  });
});
