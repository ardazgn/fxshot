import { describe, expect, it } from 'vitest';
import { EMBED_GONE_MS, EMBED_MAX_VIEWS, EMBED_POLL_MS, EmbedBridge } from '../src/client/embed';
import { parseEmbedCommand, parseEmbedQuery } from '../src/shared/embedparams';

function rig() {
  let now = 0;
  let n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const out: [string, string, unknown][] = [];
  const b = new EmbedBridge({
    emitServer: (op, rid, args) => void out.push([op, rid, args]),
    setTimeout: (fn, ms) => (timers.set(++n, { at: now + ms, fn }), n),
    clearTimeout: (h) => void timers.delete(h as number),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [k, t] of [...timers]) if (t.at <= now && timers.delete(k)) t.fn();
  };
  /** opens a poll; `got` fills when it is answered */
  const poll = (id: string) => {
    const got: unknown[][] = [];
    b.onPoll({ id }, (e) => got.push(e));
    return got;
  };
  const open = (id: string) => void poll(id); // answered at once with hello
  const start = (id: string, player: number, rid = '1') => b.onCall({ id, op: 'liveStart', rid, args: { player } });
  return { b, out, advance, poll, open, start };
}
const A = 'aaaaaaaa';
const B = 'bbbbbbbb';
const answer = (sid: string, player: number) => ({ ok: true, data: { sid, player } });

describe('EmbedBridge', () => {
  it('says hello, then holds the poll until something arrives', () => {
    const r = rig();
    expect(r.poll(A)).toEqual([[{ ev: 'hello' }]]);
    const p = r.poll(A);
    expect(p).toEqual([]);
    r.start(A, 5);
    expect(r.out).toEqual([['liveStart', `e.${A}.1`, { player: 5 }]]);
    expect(r.b.onRes(`e.${A}.1`, answer('s1', 5))).toBe(true);
    expect(p).toEqual([[{ ev: 'res', rid: '1', result: answer('s1', 5) }]]);
    // between two polls everything waits, in order
    r.b.onLiveFrame({ sid: 's1', seq: 0 });
    r.b.onLiveFrame({ sid: 'other', seq: 0 });
    r.b.onLiveFrame({ sid: 's1', seq: 1 });
    expect(r.poll(A)).toEqual([[{ ev: 'lframe', data: { sid: 's1', seq: 0 } }, { ev: 'lframe', data: { sid: 's1', seq: 1 } }]]);
  });

  it('answers an idle poll empty; without a new one the view ends', () => {
    const r = rig();
    r.open(A);
    const p = r.poll(A);
    r.start(A, 5);
    r.advance(EMBED_POLL_MS);
    expect(p).toEqual([[]]);
    r.poll(A); // still there
    r.advance(EMBED_POLL_MS);
    expect(r.out.map((x) => x[0])).toEqual(['liveStart']);
    r.advance(EMBED_GONE_MS);
    expect(r.out[1]).toEqual(['liveStop', `e.${A}.x`, { player: 5 }]);
    expect(r.b.size).toBe(0);
    expect(r.poll(A)).toEqual([[{ ev: 'hello' }]]); // it was only frozen: it starts again
  });

  it('bye stops at once', () => {
    const r = rig();
    r.open(A);
    r.start(A, 5);
    r.b.onCall({ id: A, op: 'bye' });
    expect(r.out[1]![0]).toBe('liveStop');
  });

  it('keeps the offer that beats the liveStart answer; other players go to the panel', () => {
    const r = rig();
    r.open(A);
    r.start(A, 5);
    expect(r.b.onRtc('s1', '5', { t: 'bye' })).toBe(true);
    expect(r.b.onRtc('s1', '6', { t: 'bye' })).toBe(false);
    expect(r.poll(A)).toEqual([[{ ev: 'rtc', data: { sid: 's1', msg: { t: 'bye' } } }]]);
    r.b.onRes(`e.${A}.1`, answer('s1', 5));
    expect(r.b.onRtc('s2', '5', { t: 'bye' })).toBe(false); // another session
  });

  it('a second iframe for the same player takes over: stop comes before the new start', () => {
    const r = rig();
    r.open(A);
    r.open(B);
    r.start(A, 5);
    r.start(B, 5);
    expect(r.out.map((x) => [x[0], x[1].slice(2, 3)])).toEqual([['liveStart', 'a'], ['liveStop', 'a'], ['liveStart', 'b']]);
    expect(r.poll(A)).toEqual([[{ ev: 'liveEnded', data: { reason: 'replaced' } }]]);
    r.b.onEv('liveEnded', { player: 5, reason: 'timeout' });
    expect(r.poll(B)).toEqual([[{ ev: 'liveEnded', data: { player: 5, reason: 'timeout' } }]]);
  });

  it('only passes live ops of the watched player, and only well-formed calls', () => {
    const r = rig();
    r.open(A);
    r.start(A, 5);
    r.b.onCall({ id: A, op: 'delete', rid: '2', args: { player: 5, id: 'x' } });
    r.b.onCall({ id: A, op: 'liveParams', rid: '2', args: { player: 6, fps: 30 } });
    r.b.onCall({ id: A, op: 'liveParams', rid: '../', args: { player: 5, fps: 30 } });
    r.b.onCall({ id: B, op: 'liveStart', rid: '2', args: { player: 5 } });
    r.b.onCall(null);
    expect(r.out).toHaveLength(1);
    r.b.onCall({ id: A, op: 'liveParams', rid: '2', args: { player: 5, fps: 30 } });
    expect(r.out).toHaveLength(2);
    expect(r.b.onRes('p12', { ok: true })).toBe(false); // the panel's answer
  });

  it('is bounded', () => {
    const r = rig();
    for (let i = 0; i < EMBED_MAX_VIEWS + 3; i++) r.open('view00' + String(i).padStart(2, '0'));
    expect(r.b.size).toBe(EMBED_MAX_VIEWS);
    const id = 'view0000';
    r.start(id, 5);
    r.b.onRes(`e.${id}.1`, answer('s', 5));
    for (let i = 0; i < 500; i++) r.b.onLiveFrame({ sid: 's' });
    expect(r.poll(id)[0]!.length).toBeLessThan(100);
  });
});

describe('embed address and messages', () => {
  it('reads the query and ignores nonsense', () => {
    expect(parseEmbedQuery('?player=12&height=720&fps=30&transport=relay&fit=cover&stats=1')).toEqual({ player: 12, height: 720, fps: 30, transport: 'relay', fit: 'cover', stats: true });
    expect(parseEmbedQuery('?player=abc&height=9999&fps=0&transport=ftp&fit=x')).toEqual({ player: null, fit: 'contain', stats: false });
  });
  it('commands', () => {
    expect(parseEmbedCommand({ type: 'fxshot:play', player: 3, height: 720 })).toEqual({ type: 'play', player: 3, height: 720 });
    expect(parseEmbedCommand({ type: 'fxshot:play' })).toEqual({ type: 'play' });
    expect(parseEmbedCommand({ type: 'fxshot:play', player: 'x' })).toBeNull();
    expect(parseEmbedCommand({ type: 'fxshot:quality' })).toBeNull();
    expect(parseEmbedCommand({ type: 'fxshot:stop' })).toEqual({ type: 'stop' });
    expect(parseEmbedCommand('x')).toBeNull();
  });
});
