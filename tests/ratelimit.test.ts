import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../src/shared/ratelimit';

describe('RateLimiter', () => {
  it('allows up to the limit then blocks, per key', () => {
    const t = 0;
    const r = new RateLimiter(() => t);
    expect(r.hit('a', 2)).toBe(true);
    expect(r.hit('a', 2)).toBe(true);
    expect(r.hit('a', 2)).toBe(false);
    expect(r.hit('b', 2)).toBe(true);
  });
  it('slides', () => {
    let t = 0;
    const r = new RateLimiter(() => t);
    r.hit('a', 2);
    t = 30_000;
    r.hit('a', 2);
    t = 59_999;
    expect(r.hit('a', 2)).toBe(false);
    t = 60_000;
    expect(r.hit('a', 2)).toBe(true);
    expect(r.hit('a', 2)).toBe(false);
  });
  it('rejected hits are not recorded', () => {
    let t = 0;
    const r = new RateLimiter(() => t);
    r.hit('a', 1);
    t = 10_000;
    r.hit('a', 1);
    r.hit('a', 1);
    t = 60_000;
    expect(r.hit('a', 1)).toBe(true);
  });
  it('reset and prune', () => {
    let t = 0;
    const r = new RateLimiter(() => t);
    r.hit('a', 1);
    r.reset('a');
    expect(r.hit('a', 1)).toBe(true);
    t = 100_000;
    r.prune();
    expect(r.hit('a', 1)).toBe(true);
  });
  it('limit 0 blocks everything', () => {
    expect(new RateLimiter(() => 0).hit('a', 0)).toBe(false);
  });
});
