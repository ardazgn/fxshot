import { describe, it, expect } from 'vitest';
import { sniffMime, mimeMatches } from '../src/shared/magic';

const b = (...n: number[]) => new Uint8Array(n);
const ascii = (s: string) => Array.from(s).map((c) => c.charCodeAt(0));

describe('sniffMime', () => {
  it('png', () => expect(sniffMime(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png'));
  it('png truncated', () => expect(sniffMime(b(0x89, 0x50, 0x4e, 0x47))).toBeNull());
  it('jpeg', () => expect(sniffMime(b(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg'));
  it('webp', () => {
    expect(sniffMime(b(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 ')))).toBe('image/webp');
    expect(sniffMime(b(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVEfmt ')))).toBeNull();
  });
  it('webm', () => expect(sniffMime(b(0x1a, 0x45, 0xdf, 0xa3, 0x9f))).toBe('video/webm'));
  it('mp4', () => expect(sniffMime(b(0, 0, 0, 0x18, ...ascii('ftypisom')))).toBe('video/mp4'));
  it('unknown / empty', () => {
    expect(sniffMime(b())).toBeNull();
    expect(sniffMime(b(1, 2, 3))).toBeNull();
    expect(sniffMime(new Uint8Array(ascii('<html><script>')))).toBeNull();
  });
});

describe('mimeMatches', () => {
  it('ignores params and case', () => {
    expect(mimeMatches('video/webm;codecs=vp9', 'video/webm')).toBe(true);
    expect(mimeMatches('VIDEO/WEBM ; codecs=vp8', 'video/webm')).toBe(true);
  });
  it('jpg equals jpeg', () => {
    expect(mimeMatches('image/jpg', 'image/jpeg')).toBe(true);
    expect(mimeMatches('image/jpeg', 'image/jpeg')).toBe(true);
  });
  it('mismatch and null', () => {
    expect(mimeMatches('image/png', 'image/jpeg')).toBe(false);
    expect(mimeMatches('video/webm', 'video/mp4')).toBe(false);
    expect(mimeMatches('image/png', null)).toBe(false);
    expect(mimeMatches('', 'image/png')).toBe(false);
  });
});
