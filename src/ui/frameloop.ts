// Drift-free timer loop (timing math in timing.ts). GLUE: setTimeout.
import { nextFrame } from './timing';

/** Calls `onFrame(index, nowMs)` at `fps`, skipping slots when late. Returns a stop function. */
export function startFrameLoop(fps: number, onFrame: (index: number, nowMs: number) => void): () => void {
  const t0 = performance.now();
  let last = -1;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const loop = () => {
    if (stopped) return;
    const nf = nextFrame(t0, performance.now(), fps, last);
    timer = setTimeout(() => {
      if (stopped) return;
      last = nf.index;
      onFrame(nf.index, performance.now());
      loop();
    }, nf.delayMs);
  };
  loop();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
