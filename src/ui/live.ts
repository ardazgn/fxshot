// Player-side live sender (DESIGN 9.4 + 9.10): its own GameView draws the live canvas while any watcher exists.
//  - relay watchers: the WebCodecs encoder (only while at least one relay watcher exists) posts every chunk to the
//    client as a LiveFrame;
//  - WebRTC watchers: the same canvas, captured as a MediaStream, goes out over RTCPeerConnections (src/ui/rtc.ts).
// GLUE CODE; the receiving side (reorder buffer, ABR) is pure, in src/shared.
import { computeOutput } from '../shared/geometry';
import { FragmentBudget, bitrateForBudgetRate } from '../shared/relaylimit';
import type { LiveFrame, LiveParams, NuiLiveMessage, NuiRtcMessage } from '../shared/protocol';
import { createEncoder } from './encoder';
import type { EncoderHandle } from './encoder';
import { startFrameLoop } from './frameloop';
import type { GameView } from './gameview';
import { RtcPlayer } from './rtc';
import { toBase64 } from './upload';

/** Frames that may wait for the client at once: one at 15 fps, two at 30, four at 60 (about 60 ms). */
function maxInflight(fps: number): number {
  return Math.max(1, Math.ceil(fps * 0.06));
}

export interface LiveDeps {
  createView(): GameView | null;
  post(name: string, body: unknown): Promise<void>;
}

export class LiveSender {
  private sid: string | null = null;
  private params: LiveParams | null = null;
  private relayOn = true;
  private enc: EncoderHandle | null = null;
  private encGen = 0;
  private view: GameView | null = null;
  private geom: { width: number; height: number; uv: ReturnType<typeof computeOutput>['uv']; taps: ReturnType<typeof computeOutput>['taps'] } | null = null;
  private stopLoop: (() => void) | null = null;
  private loopFps = 0;
  private stream: MediaStream | null = null;
  private forceKey = true;
  private seq = 0;
  private inflight = 0;
  private dropUntilKey = false;
  private gen = 0;
  private t0 = 0;
  /** messages that arrived while the view was still being prepared */
  private queue: (() => void)[] | null = null;
  private lastKey = -Infinity;
  /** only on servers that limit latent fragments */
  private budget: FragmentBudget | null = null;
  private readonly rtc: RtcPlayer;
  drops = 0;

  constructor(private readonly deps: LiveDeps) {
    this.rtc = new RtcPlayer({
      stream: () => this.captureStream(),
      send: (watcher, msg) => {
        if (this.sid) void deps.post('fxshot_rtc', { sid: this.sid, peer: watcher, msg, role: 'player' });
      },
      onCount: () => this.ensureLoop(),
    });
  }

  handle(m: NuiLiveMessage): void {
    if (m.action === 'start' && m.params) {
      void this.start(m.sid, m.params, m.relay !== false);
      return;
    }
    if (m.action === 'stop') return this.stop(m.sid);
    if (m.sid !== this.sid) return;
    const apply = () => this.apply(m);
    if (this.queue) this.queue.push(apply);
    else apply();
  }

  /** answer / ice / bye from an admin (the offerer is this side). */
  signal(m: NuiRtcMessage): void {
    if (m.sid !== this.sid) return;
    const apply = () => void this.rtc.signal(m.peer, m.msg);
    if (this.queue) this.queue.push(apply);
    else apply();
  }

  private apply(m: NuiLiveMessage): void {
    const p = this.params;
    if (!p) return;
    switch (m.action) {
      case 'key':
        this.forceKey = true;
        break;
      case 'encoder':
        this.setRelay(m.on === true);
        break;
      case 'bitrate':
        if (m.bitrate) this.setRelayBitrate(m.bitrate);
        break;
      case 'budget':
        if (m.fragmentsPerSecond) this.setBudget(m.fragmentsPerSecond);
        break;
      case 'params':
        if (m.patch) this.setParams(m.patch);
        break;
      case 'rtcWatch':
        if (m.watcher) void this.rtc.watch(m.watcher, m.iceServers ?? [], m.policy ?? 'all');
        break;
    }
  }

  private stop(sid: string): void {
    if (this.sid !== sid) return;
    this.gen++;
    this.encGen++;
    this.stopLoop?.();
    this.stopLoop = null;
    this.loopFps = 0;
    this.rtc.closeAll();
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.enc?.close();
    this.enc = null;
    this.view?.dispose();
    this.view = null;
    this.geom = null;
    this.params = null;
    this.queue = null;
    this.sid = null;
    if (this.drops) console.log(`[fxshot] live stopped, ${this.drops} frames dropped`);
  }

  private captureStream(): MediaStream | null {
    if (this.stream) return this.stream;
    const c = this.view?.canvas;
    if (!c || typeof c.captureStream !== 'function') return null;
    // No frame-rate argument: a frame is captured whenever the loop draws, so a later change of fps just works.
    this.stream = c.captureStream();
    return this.stream;
  }

  private async start(sid: string, params: LiveParams, relay: boolean): Promise<void> {
    if (this.sid) this.stop(this.sid);
    const gen = ++this.gen;
    this.sid = sid;
    this.params = { ...params };
    this.budget = params.fragmentsPerSecond ? new FragmentBudget(params.fragmentsPerSecond) : null;
    this.relayOn = relay;
    this.seq = 0;
    this.drops = 0;
    this.inflight = 0;
    this.dropUntilKey = false;
    this.forceKey = true;
    this.lastKey = -Infinity;
    this.queue = [];
    const view = this.deps.createView();
    if (!view || !(await view.prepare()) || gen !== this.gen) {
      view?.dispose();
      if (gen === this.gen) {
        console.warn('[fxshot] live: game view not available');
        this.sid = null;
        this.params = null;
        this.queue = null;
      }
      return;
    }
    this.view = view;
    this.t0 = performance.now();
    this.rtc.setBitrate(params.bitrate);
    this.applyGeometry();
    const queued = this.queue;
    this.queue = null;
    this.ensureEncoder();
    this.ensureLoop();
    for (const fn of queued ?? []) fn();
  }

  /** Canvas size from the source texture and the current height (the RTC track follows the canvas). */
  private applyGeometry(): void {
    const view = this.view;
    const p = this.params;
    if (!view || !p) return;
    const t = view.textureSize();
    const src = t ? { w: t.width, h: t.height } : { w: window.innerWidth || 1920, h: window.innerHeight || 1080 };
    const g = computeOutput(src, { height: p.height, evenDims: true });
    view.resize(g.width, g.height);
    this.geom = { width: g.width, height: g.height, uv: g.uv, taps: g.taps };
  }

  /** The canvas is drawn while any watcher exists: relay (encoder on) or WebRTC. */
  private ensureLoop(): void {
    const p = this.params;
    const want = !!this.view && !!p && (this.relayOn || this.rtc.size > 0);
    if (!want) {
      this.stopLoop?.();
      this.stopLoop = null;
      this.loopFps = 0;
      return;
    }
    if (this.stopLoop && this.loopFps === p!.fps) return;
    this.stopLoop?.();
    this.loopFps = p!.fps;
    const gen = this.gen;
    this.stopLoop = startFrameLoop(p!.fps, (_i, now) => {
      if (gen !== this.gen) return;
      const view = this.view;
      const g = this.geom;
      if (!view || !g || view.lost) return;
      const enc = this.enc;
      const encoding = !!enc && !enc.failed() && this.relayOn && enc.queueSize() <= 2 && (this.budget?.ready(now) ?? true);
      if (!encoding && this.rtc.size === 0) return;
      view.draw(g.uv, g.taps);
      if (!encoding || !enc) return;
      const key = this.forceKey || now - this.lastKey >= p!.keyframeSeconds * 1000 - 1;
      if (enc.encode(view.canvas, now, key) && key) {
        this.forceKey = false;
        this.lastKey = now;
      }
    });
  }

  /** (Re)creates the WebCodecs encoder when relay watchers exist; closes it when none are left. */
  private ensureEncoder(): void {
    if (!this.relayOn) {
      this.enc?.close();
      this.enc = null;
      this.encGen++;
      return;
    }
    if (this.enc && !this.enc.failed()) return;
    this.enc?.close();
    this.enc = null;
    const p = this.params;
    const g = this.geom;
    const sid = this.sid;
    if (!p || !g || !sid) return;
    const gen = this.gen;
    const encGen = ++this.encGen;
    const bitrate = this.encBitrate(p);
    void createEncoder({
      width: g.width,
      height: g.height,
      fps: p.fps,
      bitrate,
      onChunk: (c) => {
        if (gen !== this.gen || encGen !== this.encGen) return;
        this.send(sid, c.key, c.ts, c.bytes, g.width, g.height);
      },
      onError: (e) => console.warn('[fxshot] live encoder error', e),
    }).then((enc) => {
      if (!enc || gen !== this.gen || encGen !== this.encGen) {
        enc?.close();
        if (!enc && gen === this.gen) console.warn('[fxshot] live: no VideoEncoder for vp8/vp9');
        return;
      }
      this.enc = enc;
      // the rate may have changed while the encoder was being created
      const now = this.encBitrate(p);
      if (now !== bitrate) enc.setBitrate(now);
      this.forceKey = true;
      this.ensureLoop();
    });
  }

  private setRelay(on: boolean): void {
    if (this.relayOn === on) {
      if (on) this.forceKey = true;
      return;
    }
    this.relayOn = on;
    this.forceKey = true;
    this.dropUntilKey = false;
    this.ensureEncoder();
    this.ensureLoop();
  }

  /** ABR / server aggregate: reconfigure the running encoder, then a keyframe. */
  private setRelayBitrate(bps: number): void {
    const p = this.params;
    if (!p) return;
    p.bitrate = bps;
    this.applyBitrate(p);
  }

  /** The relay encoder's bitrate: what the session wants, held inside the fragment budget. */
  private encBitrate(p: LiveParams): number {
    return p.fragmentsPerSecond ? Math.min(p.bitrate, bitrateForBudgetRate(p.fragmentsPerSecond, p.fps)) : p.bitrate;
  }

  /** An upload started (half the budget) or ended (all of it). */
  private setBudget(perSecond: number): void {
    const p = this.params;
    if (!p || !this.budget) return;
    const before = this.encBitrate(p);
    p.fragmentsPerSecond = perSecond;
    this.budget.setRate(perSecond);
    if (this.encBitrate(p) !== before) this.applyBitrate(p);
  }

  private applyBitrate(p: LiveParams): void {
    if (this.enc && !this.enc.setBitrate(this.encBitrate(p))) {
      this.enc.close();
      this.enc = null;
      this.ensureEncoder();
    }
    this.forceKey = true;
  }

  /** Quality selector: new height / fps. The encoder is recreated for the new size (a stale chunk can never carry the wrong size). */
  private setParams(patch: { height?: number; fps?: number; bitrate?: number }): void {
    const p = this.params;
    if (!p) return;
    if (patch.height !== undefined) p.height = patch.height;
    if (patch.fps !== undefined) p.fps = patch.fps;
    if (patch.bitrate !== undefined) {
      p.bitrate = patch.bitrate;
      this.rtc.setBitrate(patch.bitrate);
    }
    this.applyGeometry();
    this.enc?.close();
    this.enc = null;
    this.forceKey = true;
    this.dropUntilKey = false;
    this.ensureEncoder();
    this.ensureLoop();
  }

  private send(sid: string, key: boolean, tsMs: number, bytes: Uint8Array, width: number, height: number): void {
    // While the previous frame is still on its way, delta frames are dropped (low latency beats completeness).
    // After a drop the stream is undecodable until the next keyframe, so ask for one right away.
    if (this.dropUntilKey && !key) {
      this.drops++;
      return;
    }
    // A callback is answered on the next game frame (about 16 ms), so a few may overlap at high frame rates.
    if (this.inflight >= maxInflight(this.params?.fps ?? 15) && !key) {
      this.drops++;
      this.dropUntilKey = true;
      this.forceKey = true;
      return;
    }
    if (key) this.dropUntilKey = false;
    const enc = this.enc;
    if (!enc) return;
    const frame: LiveFrame = {
      sid,
      seq: this.seq++,
      key,
      ts: Math.max(0, Math.round((tsMs - this.t0) * 1000)),
      codec: enc.codec,
      width,
      height,
      data: toBase64(bytes),
    };
    this.budget?.charge(frame.data.length);
    this.inflight++;
    void this.deps.post('fxshot_live', frame).finally(() => {
      this.inflight--;
    });
  }
}
