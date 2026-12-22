// Drift-free frame scheduling math for the recorder loop.

export function frameIntervalMs(fps: number): number {
  return 1000 / Math.max(1, fps);
}

export interface NextFrame {
  /** Index of the frame to draw next. */
  index: number;
  /** How long to wait before drawing it (ms, >= 0). */
  delayMs: number;
  /** Frame slots skipped because we were running late. */
  skipped: number;
}

/**
 * Frame i is due at `startMs + i * interval`. After drawing frame `lastIndex` at `nowMs`, returns the next due
 * frame. If we are more than one whole frame late, slots are skipped instead of bursting to catch up.
 */
export function nextFrame(startMs: number, nowMs: number, fps: number, lastIndex: number): NextFrame {
  const interval = frameIntervalMs(fps);
  let index = lastIndex + 1;
  const due = startMs + index * interval;
  let skipped = 0;
  if (nowMs - due >= interval) {
    const current = Math.floor((nowMs - startMs) / interval);
    const target = Math.max(index, current + 1);
    skipped = target - index;
    index = target;
  }
  return { index, delayMs: Math.max(0, startMs + index * interval - nowMs), skipped };
}
