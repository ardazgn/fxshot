// Admin side of the WebRTC live transport (DESIGN 9.10.1): one RTCPeerConnection that receives the player's canvas
// track into a <video>. The admin is the answerer. GLUE CODE (needs a real Chromium); the signaling format and its
// validation are pure, in src/shared/signaling.ts.
import type { IceServer, IceTransportPolicy } from '../../shared/ice';
import type { Signal, SignalCandidate } from '../../shared/signaling';

export interface RtcWatchStats {
  fps: number;
  kbps: number;
  /** round trip time of the selected candidate pair in ms, or -1 when unknown */
  rttMs: number;
  lost: number;
  width: number;
  height: number;
}

export interface RtcWatchEvents {
  stats(s: RtcWatchStats): void;
  /** the first video frame is playing */
  connected(): void;
  /** `timeout`: not connected within the limit; `failed`/`closed`: the connection broke or the player said bye */
  failed(reason: 'timeout' | 'failed' | 'closed'): void;
}

export function rtcSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}

function toCandidate(c: RTCIceCandidate): SignalCandidate {
  const out: SignalCandidate = { candidate: c.candidate };
  if (c.sdpMid !== null && c.sdpMid !== undefined) out.sdpMid = c.sdpMid;
  if (c.sdpMLineIndex !== null && c.sdpMLineIndex !== undefined) out.sdpMLineIndex = c.sdpMLineIndex;
  if (c.usernameFragment) out.usernameFragment = c.usernameFragment;
  return out;
}

export class RtcWatcher {
  private readonly pc: RTCPeerConnection;
  private remoteSet = false;
  private pendingIce: RTCIceCandidateInit[] = [];
  private timeout: ReturnType<typeof setTimeout> | null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private done = false;
  private connectedOnce = false;
  private last = { at: 0, bytes: 0, frames: 0 };

  constructor(
    private readonly video: HTMLVideoElement,
    iceServers: IceServer[],
    policy: IceTransportPolicy,
    timeoutMs: number,
    private readonly ev: RtcWatchEvents,
    private readonly send: (msg: Signal) => void,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[], iceTransportPolicy: policy });
    this.pc.ontrack = (e) => {
      try {
        // lowest playout delay the browser allows: this is a live view
        (e.receiver as RTCRtpReceiver & { playoutDelayHint?: number; jitterBufferTarget?: number }).playoutDelayHint = 0;
        (e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number }).jitterBufferTarget = 0;
      } catch {
        /* optional */
      }
      video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void video.play().catch(() => undefined);
    };
    this.pc.onicecandidate = (e) => {
      if (e.candidate && !this.done) this.send({ t: 'ice', candidate: toCandidate(e.candidate) });
    };
    this.pc.onconnectionstatechange = () => {
      const st = this.pc.connectionState;
      if (st === 'connected' && !this.connectedOnce) {
        this.connectedOnce = true;
        if (this.timeout) clearTimeout(this.timeout);
        this.timeout = null;
        this.ev.connected();
        this.statsTimer = setInterval(() => void this.poll(), 1000);
      } else if (st === 'failed' || st === 'closed') this.fail(st);
    };
    this.timeout = setTimeout(() => this.fail('timeout'), timeoutMs);
  }

  /** offer / ice / bye from the player */
  async signal(msg: Signal): Promise<void> {
    if (this.done) return;
    try {
      if (msg.t === 'offer' && msg.sdp) {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        this.remoteSet = true;
        for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c);
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        if (!this.done && this.pc.localDescription) this.send({ t: 'answer', sdp: this.pc.localDescription.sdp });
      } else if (msg.t === 'ice' && msg.candidate) {
        const c: RTCIceCandidateInit = { ...msg.candidate };
        if (this.remoteSet) await this.pc.addIceCandidate(c);
        else this.pendingIce.push(c);
      } else if (msg.t === 'bye') {
        this.fail('closed');
      }
    } catch (e) {
      console.warn('[fxshot] rtc watch signal failed', e);
      this.fail('failed');
    }
  }

  private async poll(): Promise<void> {
    if (this.done) return;
    let report: RTCStatsReport;
    try {
      report = await this.pc.getStats();
    } catch {
      return;
    }
    const now = performance.now();
    let bytes = 0;
    let frames = 0;
    let fps = 0;
    let lost = 0;
    let w = 0;
    let h = 0;
    let rtt = -1;
    report.forEach((r: Record<string, unknown> & { type: string }) => {
      if (r.type === 'inbound-rtp' && (r.kind === 'video' || r.mediaType === 'video')) {
        bytes = Number(r.bytesReceived ?? 0);
        frames = Number(r.framesDecoded ?? 0);
        fps = Number(r.framesPerSecond ?? 0);
        lost = Number(r.packetsLost ?? 0);
        w = Number(r.frameWidth ?? 0);
        h = Number(r.frameHeight ?? 0);
      } else if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated === true || r.selected === true) && typeof r.currentRoundTripTime === 'number') {
        rtt = Math.round(r.currentRoundTripTime * 1000);
      }
    });
    const dt = this.last.at ? (now - this.last.at) / 1000 : 0;
    if (dt > 0) {
      if (!fps) fps = Math.round((frames - this.last.frames) / dt);
      this.ev.stats({ fps: Math.round(fps), kbps: Math.max(0, Math.round(((bytes - this.last.bytes) * 8) / 1000 / dt)), rttMs: rtt, lost, width: w, height: h });
    }
    this.last = { at: now, bytes, frames };
  }

  private fail(reason: 'timeout' | 'failed' | 'closed'): void {
    if (this.done) return;
    this.stop();
    this.ev.failed(reason);
  }

  /** Closes the connection; no event is sent. */
  stop(): void {
    this.done = true;
    if (this.timeout) clearTimeout(this.timeout);
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.timeout = null;
    this.statsTimer = null;
    this.pc.ontrack = null;
    this.pc.onicecandidate = null;
    this.pc.onconnectionstatechange = null;
    try {
      this.pc.close();
    } catch {
      /* already closed */
    }
    this.video.srcObject = null;
  }
}
