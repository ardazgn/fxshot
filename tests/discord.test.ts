import { describe, it, expect } from 'vitest';
import { buildDiscordPayload, DISCORD_LIMITS } from '../src/shared/discord';

describe('buildDiscordPayload', () => {
  const meta = { playerName: 'Arda', playerId: 12, kind: 'image' as const, bytes: 2_097_152, width: 1280, height: 720, reason: 'cheat check', timestamp: new Date('2026-12-15T21:04:05Z'), fileName: 'a.png' };
  it('builds embed', () => {
    const p = buildDiscordPayload(meta);
    expect(p.allowed_mentions).toEqual({ parse: [] });
    expect(p.embeds).toHaveLength(1);
    const e = p.embeds[0]!;
    expect(e.timestamp).toBe('2026-12-15T21:04:05.000Z');
    expect(e.description).toBe('cheat check');
    expect(e.image).toEqual({ url: 'attachment://a.png' });
    const f = Object.fromEntries(e.fields.map((x) => [x.name, x.value]));
    expect(f.Player).toBe('Arda (#12)');
    expect(f.Size).toBe('2.00 MB');
    expect(f.Resolution).toBe('1280x720');
    expect(f.Type).toBe('Screenshot');
  });
  it('video has duration and no image', () => {
    const p = buildDiscordPayload({ ...meta, kind: 'video', durationMs: 10_500, fileName: 'a.webm' });
    const e = p.embeds[0]!;
    expect(e.image).toBeUndefined();
    expect(e.fields.find((x) => x.name === 'Duration')!.value).toBe('10.5 s');
  });
  it('truncates to Discord limits', () => {
    const long = 'x'.repeat(10_000);
    const p = buildDiscordPayload({ ...meta, playerName: long, reason: long });
    expect(p.content.length).toBeLessThanOrEqual(DISCORD_LIMITS.content);
    const e = p.embeds[0]!;
    expect(e.title.length).toBeLessThanOrEqual(256);
    expect(e.description!.length).toBeLessThanOrEqual(4096);
    for (const f of e.fields) {
      expect(f.value.length).toBeLessThanOrEqual(1024);
      expect(f.name.length).toBeLessThanOrEqual(256);
    }
    expect(e.description!.endsWith('…')).toBe(true);
  });
  it('defuses @everyone / @here', () => {
    const p = buildDiscordPayload({ ...meta, playerName: '@everyone', reason: 'hi @here and @Everyone' });
    const s = JSON.stringify(p);
    expect(s).not.toMatch(/@everyone/i);
    expect(s).not.toMatch(/@here/i);
    expect(p.allowed_mentions.parse).toEqual([]);
  });
  it('handles missing fields and bad timestamp', () => {
    const p = buildDiscordPayload({ kind: 'image', timestamp: 'garbage' });
    expect(p.embeds[0]!.timestamp).toMatch(/^\d{4}-/);
    expect(p.embeds[0]!.description).toBeUndefined();
    expect(p.content).toContain('unknown');
  });
  it('is JSON serialisable', () => {
    expect(() => JSON.parse(JSON.stringify(buildDiscordPayload(meta)))).not.toThrow();
  });
  it('small sizes', () => {
    const f = (b: number) => buildDiscordPayload({ ...meta, bytes: b }).embeds[0]!.fields.find((x) => x.name === 'Size')!.value;
    expect(f(500)).toBe('500 B');
    expect(f(2048)).toBe('2.0 KB');
  });

  it('replay label, thumb as embed image, sha256 footer', () => {
    const p = buildDiscordPayload({ ...meta, kind: 'replay', durationMs: 30_000, fileName: 'r.webm', thumbFileName: 'thumb.jpg', sha256: 'abcdef0123456789ffff' });
    const e = p.embeds[0]!;
    expect(p.content).toContain('replay');
    expect(e.fields.find((x) => x.name === 'Type')!.value).toBe('Replay');
    expect(e.image).toEqual({ url: 'attachment://thumb.jpg' });
    expect(e.footer).toEqual({ text: 'sha256:abcdef0123456789' });
  });
  it('an attached image keeps the file as embed image even when a thumb is attached', () => {
    expect(buildDiscordPayload({ ...meta, thumbFileName: 'thumb.jpg' }).embeds[0]!.image).toEqual({ url: 'attachment://a.png' });
  });
  it('overflow link: embed url + field, thumb as image, no attachment reference to the file', () => {
    const p = buildDiscordPayload({ ...meta, link: 'https://cdn.example.com/a.png', thumbFileName: 'thumb.jpg' });
    const e = p.embeds[0]!;
    expect(e.url).toBe('https://cdn.example.com/a.png');
    expect(e.fields.find((x) => x.name === 'File')!.value).toBe('[open](https://cdn.example.com/a.png)');
    expect(e.image).toEqual({ url: 'attachment://thumb.jpg' });
    const noThumb = buildDiscordPayload({ ...meta, link: 'https://cdn.example.com/a.png' }).embeds[0]!;
    expect(noThumb.image).toBeUndefined();
  });
  it('a very long link is kept in embed.url only when it fits, and never breaks the field limit', () => {
    const long = 'https://x.test/' + 'a'.repeat(1500);
    const e = buildDiscordPayload({ ...meta, link: long }).embeds[0]!;
    expect(e.url).toBe(long);
    expect(e.fields.find((x) => x.name === 'File')).toBeUndefined();
    const huge = buildDiscordPayload({ ...meta, link: 'https://x.test/' + 'a'.repeat(3000) }).embeds[0]!;
    expect(huge.url).toBeUndefined();
  });
});
