// 9.10.1 player side of the WebRTC live transport: one RTCPeerConnection per watching admin, all sending the same
// live canvas track. The player is the offerer. GLUE CODE (RTCPeerConnection needs a real Chromium); the signaling
// message format and its validation are pure, in src/shared/signaling.ts.
import type { IceServer, IceTransportPolicy } from '../shared/ice';
import type { Signal, SignalCandidate } from '../shared/signaling';

export interface RtcPlayerDeps {
  /** the live canvas' video stream (`canvas.captureStream()`), created on first use */
  stream(): MediaStream | null;
  /** sends a signaling message to the watcher with this server id */
  send(watcher: string, msg: Signal): void;
  /** called when the number of open peer connections changed */
  onCount(n: number): void;
}

interface Entry {
  pc: RTCPeerConnection;
  sender: RTCRtpSender | null;
  remoteSet: boolean;
  pendingIce: RTCIceCandidateInit[];
}

function toCandidate(c: RTCIceCandidate): SignalCandidate {
  const out: SignalCandidate = { candidate: c.candidate };
  if (c.sdpMid !== null && c.sdpMid !== undefined) out.sdpMid = c.sdpMid;
  if (c.sdpMLineIndex !== null && c.sdpMLineIndex !== undefined) out.sdpMLineIndex = c.sdpMLineIndex;
  if (c.usernameFragment) out.usernameFragment = c.usernameFragment;
  return out;
}

export class RtcPlayer {
  private readonly peers = new Map<string, Entry>();
  private bitrate = 0;

  constructor(private readonly d: RtcPlayerDeps) {}

  get size(): number {
    return this.peers.size;
  }

  /** Session bitrate in bits per second, applied as the sender's maxBitrate (the browser adapts below it). */
  setBitrate(bps: number): void {
    this.bitrate = bps;
    for (const e of this.peers.values()) void this.applyBitrate(e);
  }

  private async applyBitrate(e: Entry): Promise<void> {
    if (!e.sender || this.bitrate <= 0) return;
    try {
      const p = e.sender.getParameters();
      if (!p.encodings || p.encodings.length === 0) p.encodings = [{}];
      p.encodings[0]!.maxBitrate = this.bitrate;
      await e.sender.setParameters(p);
    } catch {
      /* not negotiated yet: applied again after the answer */
    }
  }

  /** The server asked for a connection to `watcher`: create the peer connection and send the offer. */
  async watch(watcher: string, iceServers: IceServer[], policy: IceTransportPolicy): Promise<void> {
    this.close(watcher, false);
    const stream = this.d.stream();
    const track = stream?.getVideoTracks()[0];
    if (!stream || !track || typeof RTCPeerConnection === 'undefined') {
      this.d.send(watcher, { t: 'bye' });
      return;
    }
    try {
      (track as MediaStreamTrack & { contentHint?: string }).contentHint = 'motion';
    } catch {
      /* optional */
    }
    const pc = new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[], iceTransportPolicy: policy });
    const entry: Entry = { pc, sender: null, remoteSet: false, pendingIce: [] };
    this.peers.set(watcher, entry);
    this.d.onCount(this.peers.size);
    pc.onicecandidate = (e) => {
      if (e.candidate && this.peers.get(watcher) === entry) this.d.send(watcher, { t: 'ice', candidate: toCandidate(e.candidate) });
    };
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.peers.get(watcher) === entry) this.close(watcher, true);
    };
    try {
      entry.sender = pc.addTrack(track, stream);
      const offer = await pc.createOffer();
      if (this.peers.get(watcher) !== entry) return;
      await pc.setLocalDescription(offer);
      if (this.peers.get(watcher) !== entry || !pc.localDescription) return;
      this.d.send(watcher, { t: 'offer', sdp: pc.localDescription.sdp });
      void this.applyBitrate(entry);
    } catch (e) {
      console.warn('[fxshot] rtc offer failed', e);
      this.close(watcher, true);
    }
  }

  /** answer / ice / bye from `watcher` */
  async signal(watcher: string, msg: Signal): Promise<void> {
    const e = this.peers.get(watcher);
    if (!e) return;
    try {
      if (msg.t === 'answer' && msg.sdp) {
        await e.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        e.remoteSet = true;
        for (const c of e.pendingIce.splice(0)) await e.pc.addIceCandidate(c);
        void this.applyBitrate(e);
      } else if (msg.t === 'ice' && msg.candidate) {
        const c: RTCIceCandidateInit = { ...msg.candidate };
        if (e.remoteSet) await e.pc.addIceCandidate(c);
        else e.pendingIce.push(c);
      } else if (msg.t === 'bye') {
        this.close(watcher, false);
      }
    } catch (err) {
      console.warn('[fxshot] rtc signal failed', err);
    }
  }

  /** Closes one connection; `tell` sends a bye to the watcher. */
  close(watcher: string, tell: boolean): void {
    const e = this.peers.get(watcher);
    if (!e) return;
    this.peers.delete(watcher);
    e.pc.onicecandidate = null;
    e.pc.onconnectionstatechange = null;
    try {
      e.pc.close();
    } catch {
      /* already closed */
    }
    if (tell) this.d.send(watcher, { t: 'bye' });
    this.d.onCount(this.peers.size);
  }

  closeAll(): void {
    for (const w of [...this.peers.keys()]) this.close(w, false);
  }
}
