import { describe, it, expect } from 'vitest';
import { TokenStore } from '../src/shared/tokens';

function mk() {
  let t = 1000;
  let ctr = 0;
  const store = new TokenStore<string>({
    now: () => t,
    random: (n) => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (ctr++ * 7 + i) & 0xff; return u; },
  });
  return { store, adv: (ms: number) => (t += ms) };
}

describe('TokenStore', () => {
  it('creates 32 hex char tokens', () => {
    const { store } = mk();
    const tok = store.create('a', 1000);
    expect(tok).toMatch(/^[0-9a-f]{32}$/);
    expect(store.get(tok)).toBe('a');
    expect(store.get(tok)).toBe('a');
  });
  it('unique tokens, also when random repeats', () => {
    let calls = 0;
    const s = new TokenStore<number>({ now: () => 0, random: (n) => new Uint8Array(n).fill(calls++ < 2 ? 1 : calls) });
    const a = s.create(1, 10);
    const b = s.create(2, 10);
    expect(a).not.toBe(b);
  });
  it('take is one-time', () => {
    const { store } = mk();
    const tok = store.create('x', 1000);
    expect(store.take(tok)).toBe('x');
    expect(store.take(tok)).toBeUndefined();
    expect(store.get(tok)).toBeUndefined();
  });
  it('expires', () => {
    const { store, adv } = mk();
    const tok = store.create('x', 1000);
    adv(999);
    expect(store.get(tok)).toBe('x');
    adv(1);
    expect(store.get(tok)).toBeUndefined();
    expect(store.size).toBe(0);
  });
  it('sweep returns expired only', () => {
    const { store, adv } = mk();
    const a = store.create('a', 100);
    const b = store.create('b', 1000);
    adv(500);
    expect(store.sweep()).toEqual([{ token: a, data: 'a' }]);
    expect(store.get(b)).toBe('b');
    expect(store.sweep()).toEqual([]);
  });
  it('unknown token and delete/entries', () => {
    const { store } = mk();
    expect(store.get('zz')).toBeUndefined();
    expect(store.take('zz')).toBeUndefined();
    const t = store.create('q', 10);
    expect(store.entries()).toEqual([[t, 'q']]);
    expect(store.delete(t)).toBe(true);
    expect(store.delete(t)).toBe(false);
  });
});
