import { describe, expect, it } from 'vitest';
import { FragmentBudget, LATENT_FRAGMENT_BYTES, latentFragmentLimit, relayBitrateCap, relayBudget } from '../src/shared/relaylimit';

const v = (n: number) => `FXServer-master SERVER v1.0.0.${n} win32`;

describe('latentFragmentLimit', () => {
  it('old builds have no limit, newer and unknown ones do', () => {
    expect(latentFragmentLimit(v(17000), '')).toBeNull();
    expect(latentFragmentLimit(v(27092), '300')).toBeNull();
    expect(latentFragmentLimit(v(38435), '')).toBe(150);
    expect(latentFragmentLimit('', '')).toBe(150);
  });
  it('uses the convar when it is a positive number', () => {
    expect(latentFragmentLimit(v(38435), '2000', '2000')).toBe(2000);
    for (const bad of ['0', '-5', 'x', ' ']) expect(latentFragmentLimit(v(38435), bad)).toBe(150);
  });
});

describe('relayBitrateCap', () => {
  it('no limit, no cap', () => expect(relayBitrateCap(null, 60)).toBe(Infinity));
  it('the fragments of a stream at the cap stay below the limit', () => {
    for (const limit of [150, 400, 2000])
      for (const fps of [10, 15, 30, 60]) {
        const perFrame = (relayBitrateCap(limit, fps) / 8 / fps) * (4 / 3) + 200; // base64 plus the other fields
        // on average a frame needs half a fragment more than its size
        expect((perFrame / LATENT_FRAGMENT_BYTES + 0.5) * fps).toBeLessThan(limit * 0.85);
      }
  });
  it('a raised limit allows more', () => expect(relayBitrateCap(2000, 60)).toBeGreaterThan(6_000_000));
});

describe('FragmentBudget', () => {
  /** Fragments sent at every tick of a 60 fps loop when each frame is `chars` long and every 120th is a keyframe. */
  function run(perSecond: number, chars: number, keyChars: number): { t: number; n: number }[] {
    const b = new FragmentBudget(perSecond);
    const out: { t: number; n: number }[] = [];
    for (let i = 0; i < 60 * 20; i++) {
      const t = (i * 1000) / 60;
      if (!b.ready(t)) continue;
      const c = i % 120 === 0 ? keyChars : chars;
      b.charge(c);
      out.push({ t, n: Math.ceil((c + 250) / LATENT_FRAGMENT_BYTES) });
    }
    return out;
  }
  it('never empties the server bucket (150/s, burst 175), however far the encoder overshoots', () => {
    const { fragmentsPerSecond } = relayBudget(150);
    for (const [d, k] of [[2_000, 60_000], [8_000, 200_000], [40_000, 300_000]] as const) {
      let tokens = 175;
      let last = 0;
      for (const f of run(fragmentsPerSecond, d, k)) {
        tokens = Math.min(175, tokens + ((f.t - last) / 1000) * 150) - f.n;
        last = f.t;
        expect(tokens).toBeGreaterThan(0);
      }
    }
  });
  it('does not hold back a stream inside the budget', () => expect(run(120, 1_000, 10_000)).toHaveLength(1200));
});
