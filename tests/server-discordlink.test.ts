import { describe, expect, it } from 'vitest';
import { createDiscordLinks, discordExpiry, messageUrl, parseDiscordMessage } from '../src/server/discordlink';
import type { HttpSendRequest } from '../src/server/targets';

const HOOK = 'https://discord.com/api/webhooks/1/tok';
const NOW = Date.parse('2026-12-22T12:00:00Z');
const cdn = (hours: number, n = 1) => `https://cdn.discordapp.com/attachments/1/${n}/f.webm?ex=${Math.floor(NOW / 1000 + hours * 3600).toString(16)}&is=1&hm=2&`;

function rig(answer: (r: HttpSendRequest) => { status: number; body: string } | Error) {
  const sends: HttpSendRequest[] = [];
  const warns: string[] = [];
  let now = NOW;
  const links = createDiscordLinks({
    now: () => now,
    log: { info() {}, warn: (m: string) => void warns.push(m), error() {} } as any,
    send: async (r) => {
      sends.push(r);
      const a = answer(r);
      if (a instanceof Error) throw a;
      return { headers: {}, ...a };
    },
  });
  return { links, sends, warns, tick: (h: number) => (now += h * 3600_000) };
}

describe('parseDiscordMessage', () => {
  it('clip: the attachment, never the thumbnail', () => {
    const b = { id: '99', attachments: [{ filename: 'thumb.jpg', url: 't' }, { filename: 'a.webm', url: 'v' }], embeds: [{ image: { url: 't' } }] };
    expect(parseDiscordMessage(JSON.stringify(b), 'video')).toEqual({ msg: '99', url: 'v' });
    expect(parseDiscordMessage(JSON.stringify({ ...b, attachments: [] }), 'replay')).toEqual({ msg: '99' });
  });
  it('image: Discord moves it into the embed', () => {
    expect(parseDiscordMessage(JSON.stringify({ id: '99', attachments: [], embeds: [{ image: { url: 'i' } }] }), 'image')).toEqual({ msg: '99', url: 'i' });
  });
  it('odd answers', () => {
    for (const b of ['', 'null', '[]', '{}', '{"id":"../x","attachments":[null],"embeds":"x"}']) expect(parseDiscordMessage(b, 'image')).toEqual({});
  });
});

it('urls', () => {
  expect(messageUrl(HOOK, '5')).toBe(`${HOOK}/messages/5`);
  expect(messageUrl(`${HOOK}/?thread_id=7`, '5')).toBe(`${HOOK}/messages/5?thread_id=7`);
  expect(discordExpiry(cdn(1))).toBe(NOW + 3600_000);
  expect(discordExpiry('https://cdn.discordapp.com/a')).toBe(0);
  for (const u of ['http://cdn.discordapp.com/a', 'https://cdn.discordapp.com.evil.example/a', 'nope']) expect(discordExpiry(u)).toBeNull();
});

describe('createDiscordLinks', () => {
  const fresh = { status: 200, body: JSON.stringify({ id: '99', attachments: [{ filename: 'a.webm', url: cdn(48, 2) }] }) };
  it('uses a link that still works, renews an old one once', async () => {
    const r = rig(() => fresh);
    expect(await r.links(HOOK, 'a', 'video', { ok: true, url: cdn(5), msg: '99' })).toBe(cdn(5));
    expect(r.sends).toHaveLength(0);
    const old = { ok: true, url: cdn(-1), msg: '99' };
    expect(await r.links(HOOK, 'a', 'video', old)).toBe(cdn(48, 2));
    expect(await r.links(HOOK, 'a', 'video', old)).toBe(cdn(48, 2));
    expect(r.sends).toMatchObject([{ method: 'GET', url: `${HOOK}/messages/99` }]);
    r.tick(47.9);
    await r.links(HOOK, 'a', 'video', old);
    expect(r.sends).toHaveLength(2);
  });
  it('null when it cannot: failed target, no message id, deleted, foreign link, network error', async () => {
    const r = rig(() => ({ status: 404, body: '' }));
    expect(await r.links(HOOK, 'a', 'video', { ok: false, msg: '99' })).toBeNull();
    expect(await r.links(HOOK, 'a', 'video', { ok: true, url: cdn(-1) })).toBeNull();
    expect(await r.links(HOOK, 'a', 'image', { ok: true })).toBeNull();
    expect(r.sends).toHaveLength(0);
    expect(await r.links(HOOK, 'a', 'video', { ok: true, msg: '99' })).toBeNull();
    const evil = rig(() => ({ status: 200, body: JSON.stringify({ attachments: [{ url: 'https://evil.example/x' }] }) }));
    expect(await evil.links(HOOK, 'a', 'video', { ok: true, msg: '99' })).toBeNull();
    const down = rig(() => new Error(`connect ${HOOK}`));
    expect(await down.links(HOOK, 'a', 'video', { ok: true, msg: '99' })).toBeNull();
    expect(down.warns.join()).not.toContain('tok');
  });
  it('an overflow link goes to the s3 target as it is', async () => {
    const r = rig(() => fresh);
    expect(await r.links(HOOK, 'a', 'video', { ok: true, url: 'https://s3.example/x.webm' })).toBe('https://s3.example/x.webm');
  });
});
