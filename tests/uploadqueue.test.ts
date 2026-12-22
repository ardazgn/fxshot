import { describe, expect, it } from 'vitest';
import { FragmentBudget, LATENT_FRAGMENT_BYTES, fragmentsOf, latentFragmentLimit, limitedUploadRate, relayBudget, slowUploadMs } from '../src/shared/relaylimit';
import { UploadQueue } from '../src/shared/uploadqueue';

/**
 * The game client's latent sender (EventReassemblyComponent NetworkTickSendList: every event is paced on its own, per
 * frame) in front of the server's bucket. Returns the lowest bucket level; below 0 the player would be dropped.
 */
function world(rate: number, burst: number) {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const events: { left: number; latency: number; last: number }[] = [];
  const st = { min: burst, sent: 0, doneAt: 0 };
  let level = burst;
  return {
    st,
    setTimeout: (fn: () => void, ms: number) => void timers.push({ at: now + ms, fn }),
    emit: (chars: number, bps: number) =>
      void events.push({ left: fragmentsOf(chars), latency: Math.max(1, Math.floor(1000 / (bps / LATENT_FRAGMENT_BYTES))), last: -1e9 }),
    now: () => now,
    /** `frame(i)`: length of game frame i in ms */
    run(ms: number, frame: (i: number) => number, each?: () => void) {
      const end = now + ms;
      for (let i = 0; now < end; i++) {
        const dt = Math.max(1, Math.round(frame(i)));
        now += dt;
        for (const t of timers.splice(0)) t.at <= now ? t.fn() : timers.push(t);
        each?.();
        level = Math.min(burst, level + (dt / 1000) * rate);
        for (const e of [...events]) {
          if (e.last + e.latency >= now) continue;
          let res = Math.min(dt, 100);
          let n = 0;
          do {
            e.left--;
            level--;
            st.sent++;
            n++;
            if (res > e.latency) res -= e.latency;
          } while (e.left > 0 && n < 64 && res > e.latency);
          e.last = now;
          if (e.left === 0) {
            events.splice(events.indexOf(e), 1);
            st.doneAt = now;
          }
        }
        st.min = Math.min(st.min, level);
      }
    },
  };
}

const FRAMES: Record<string, (i: number) => number> = {
  '30 fps': () => 33,
  '60 fps': () => 16.7,
  '144 fps': () => 7,
  '60 fps with stutters': (i) => (i % 40 === 0 ? 180 : 16.7),
  '60 then 30 fps': (i) => (i % 400 < 200 ? 16.7 : 33),
};
const B64 = (raw: number) => Math.ceil(raw / 3) * 4;

describe('uploads on a server that limits latent events (150/s, burst 175)', () => {
  const { fragmentsPerSecond } = relayBudget(150);

  it('without the queue a clip would get the player dropped', () => {
    const w = world(150, 175);
    for (let i = 0; i < 8; i++) w.emit(B64(262_144), 1_048_576);
    w.run(5_000, FRAMES['60 fps']!);
    expect(w.st.min).toBeLessThan(0);
  });

  it.each(Object.keys(FRAMES))('an 8 MB file stays below the limit at %s', (name) => {
    const w = world(150, 175);
    const q = new UploadQueue(w.setTimeout, () => fragmentsPerSecond, () => {});
    for (let i = 0; i < 128; i++) q.push(B64(65_536), (bps) => w.emit(B64(65_536), bps));
    w.run(120_000, FRAMES[name]!);
    expect(w.st.min).toBeGreaterThan(20);
    expect(w.st.sent).toBe(128 * fragmentsOf(B64(65_536)));
    expect(w.st.doneAt).toBeLessThan((8_388_608 / limitedUploadRate(150, 1_048_576)) * 1000 * 1.2);
  });

  it.each(Object.keys(FRAMES))('together with a live relay on the other half at %s', (name) => {
    const w = world(150, 175);
    const q = new UploadQueue(w.setTimeout, () => fragmentsPerSecond / 2, () => {});
    const live = new FragmentBudget(fragmentsPerSecond);
    live.setRate(fragmentsPerSecond / 2);
    for (let i = 0; i < 64; i++) q.push(B64(65_536), (bps) => w.emit(B64(65_536), bps));
    let next = 0;
    let n = 0;
    w.run(90_000, FRAMES[name]!, () => {
      if (w.now() < next || !live.ready(w.now())) return;
      next = w.now() + 33;
      const chars = n++ % 60 === 0 ? 60_000 : 5_000;
      live.charge(chars);
      w.emit(chars, 120 * LATENT_FRAGMENT_BYTES);
    });
    expect(w.st.min).toBeGreaterThan(0);
    // still inside the extra time a request of this size gets
    expect(w.st.doneAt).toBeGreaterThan(0);
    expect(q.busy).toBe(false);
    expect((64 * fragmentsOf(B64(65_536)) * 1000) / (fragmentsPerSecond / 2)).toBeLessThan(slowUploadMs(150, 1_048_576, 64 * 65_536) * 1.05);
  });

  it('clear drops the rest; idle is reported once', () => {
    const w = world(150, 175);
    let idle = 0;
    const out: number[] = [];
    const q = new UploadQueue(w.setTimeout, () => 100, () => idle++);
    for (let i = 0; i < 3; i++) q.push(1000, () => out.push(i));
    q.clear();
    w.run(1000, () => 16);
    expect([out, idle, q.busy]).toEqual([[0], 1, false]);
  });
});

describe('limits from the convars', () => {
  const v = 'FXServer-master SERVER v1.0.0.38435 win32';
  it('the smaller of rate and burst counts', () => {
    expect(latentFragmentLimit(v, '1000', '1000')).toBe(1000);
    expect(latentFragmentLimit(v, '1000', '')).toBe(175);
  });
  it('the suggested values allow the full default upload rate', () => {
    expect(relayBudget(1000).bytesPerSecond).toBeGreaterThan(1_048_576);
  });
});
