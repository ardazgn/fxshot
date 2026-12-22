// One tile of the live grid (DESIGN 9.10.5): the video of one watched player (canvas for the relay, <video> for
// WebRTC), name and transport badge, stats line and the buttons (quality, record, screenshot, focus, close).
// GLUE CODE (DOM, WebCodecs, WebRTC); the decisions are pure: src/shared/abr.ts, liveparams.ts, livetransport.ts.
import { AbrController } from '../../shared/abr';
import type { IceServer, IceTransportPolicy } from '../../shared/ice';
import type { LiveTransport } from '../../shared/livetransport';
import { HEAVY_FPS, HEAVY_HEIGHT, qualityChoices } from '../../shared/liveparams';
import type { LiveFrame } from '../../shared/protocol';
import type { Signal } from '../../shared/signaling';
import { errText, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { Segmented, avatar, btn, clear, h, icon, setBtnIcon, setDisabled, tip } from './dom';
import { LiveWatcher } from './livewatch';
import { newRid } from './rpc';
import { RtcWatcher, rtcSupported } from './rtcwatch';

/** The `liveStart` answer. */
export interface TileAnswer {
  sid: string;
  player: number;
  name: string;
  params: { fps: number; height: number; bitrate: number; minBitrate: number };
  transport: LiveTransport;
  iceServers?: IceServer[];
  iceTransportPolicy?: IceTransportPolicy;
}

export interface TileHost {
  c: PanelCtx;
  /** the close button */
  onClose(tile: LiveTile): void;
  /** the focus button or a double click */
  onFocus(tile: LiveTile): void;
}

type Mode = 'relay' | 'rtc';

export interface LiveQuality {
  height: number;
  fps: number;
  /** bitrate ceiling at this height */
  bitrate: number;
}

const NO_FRAME_ASK_S = 4;
const NO_FRAME_WARN_S = 12;

function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export class LiveTile {
  readonly el: HTMLElement;
  readonly sid: string;
  readonly playerId: number;
  name: string;
  private readonly c: PanelCtx;
  private readonly canvas: HTMLCanvasElement;
  private readonly video: HTMLVideoElement;
  private readonly msg: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly heightSeg: Segmented<string>;
  private readonly fpsSeg: Segmented<string>;
  private readonly recBtn: HTMLButtonElement | null = null;
  private readonly recChip: HTMLElement;
  private readonly focusBtn: HTMLButtonElement;
  private mode: Mode = 'relay';
  private relay: LiveWatcher | null = null;
  private abr: AbrController | null = null;
  private abrTimer: ReturnType<typeof setInterval> | null = null;
  private rtc: RtcWatcher | null = null;
  /** seconds the relay has been running without a single frame; -1 once one was drawn */
  private noFrame = 0;
  private rec: { rid: string; since: number; stopping: boolean } | null = null;
  private recTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  constructor(
    private readonly host: TileHost,
    private readonly ans: TileAnswer,
  ) {
    this.c = host.c;
    this.sid = ans.sid;
    this.playerId = ans.player;
    this.name = ans.name || `#${ans.player}`;
    const perms = this.c.info.perms;
    const caps = { maxHeight: this.c.info.live.maxHeight, maxFps: this.c.info.live.maxFps };
    const ch = qualityChoices(caps, ans.params);
    this.heightSeg = new Segmented<string>(
      ch.heights.map((x) => ({ value: String(x), label: `${x}p`, tip: `${t('live.height')} ${x}p` })),
      String(ans.params.height),
      (v) => void this.pick({ height: Number(v) }),
      { dark: true },
    );
    this.fpsSeg = new Segmented<string>(
      ch.fps.map((x) => ({ value: String(x), label: String(x), tip: `${t('live.fpsPick')}: ${x} fps` })),
      String(ans.params.fps),
      (v) => void this.pick({ fps: Number(v) }),
      { dark: true },
    );
    this.canvas = h('canvas');
    this.video = h('video');
    this.video.muted = true;
    this.video.autoplay = true;
    this.video.playsInline = true;
    this.canvas.style.display = 'none';
    this.video.style.display = 'none';
    this.msg = h('div', { class: 'lmsg' });
    this.badge = h('span', { class: 'chip' });
    this.recChip = h('span', { class: 'rec' }, h('i'), h('span'));
    this.statsEl = h('div', { class: 'stats' });
    this.focusBtn = btn({ icon: 'maximize', variant: 'subtle', small: true, tip: t('live.focus'), onclick: () => host.onFocus(this) });
    const stage = h('div', { class: 'livestage', ondblclick: () => host.onFocus(this) }, this.canvas, this.video);
    const ctl = h('div', { class: 'lctl' }, this.heightSeg.el, this.fpsSeg.el, h('span', { class: 'grow', style: 'flex:1' }));
    if (perms.capture) {
      this.recBtn = btn({ icon: 'circle-filled', variant: 'subtle', small: true, tip: t('live.record'), onclick: () => void this.toggleRecord() });
      this.recBtn.style.color = 'var(--red)';
      ctl.append(this.recBtn, btn({ icon: 'camera', variant: 'subtle', small: true, tip: t('live.screenshot'), onclick: () => void this.screenshot() }));
    }
    const closeBtn = btn({ icon: 'x', variant: 'subtle', small: true, tip: t('live.closeTile'), onclick: () => host.onClose(this) });
    closeBtn.classList.add('close');
    ctl.append(this.focusBtn, closeBtn);
    this.el = h(
      'div',
      { class: 'ltile', tabindex: '-1' },
      stage,
      this.msg,
      h('div', { class: 'ltop' }, avatar(this.name, 24), h('b', null, `${this.name} (#${ans.player})`), this.badge, h('span', { class: 'grow' }), this.recChip),
      h('div', { class: 'lbar' }, this.statsEl, ctl),
    );
    this.begin();
  }

  // ---- transports -------------------------------------------------------------------------------------

  private begin(): void {
    const tr = this.ans.transport;
    if (tr === 'relay') return this.startRelay();
    if (!rtcSupported()) {
      if (tr === 'auto') return this.startRelayAfterFallback(true);
      return this.showError(t('live.rtc.unsupported'));
    }
    this.startRtc();
  }

  private setBadge(m: Mode): void {
    this.badge.textContent = m === 'rtc' ? t('live.badge.rtc') : t('live.badge.relay');
    this.badge.className = `chip ${m === 'rtc' ? 'green' : 'blue'}`;
  }

  /** Connecting / waiting state: shimmer + spinner + text (an error shows the warning icon and no shimmer). */
  private showMessage(text: string, error = false): void {
    this.canvas.style.display = 'none';
    this.video.style.display = 'none';
    this.msg.style.display = '';
    this.msg.className = `lmsg${error ? ' err' : ''}`;
    clear(this.msg);
    const ic = icon(error ? 'alert-triangle' : 'loader-2', 28);
    if (!error) ic.classList.add('spin');
    this.msg.append(ic, h('span', null, text));
  }

  private showError(text: string): void {
    this.showMessage(text, true);
    clear(this.statsEl);
  }

  private firstFrame(): void {
    this.noFrame = -1;
    (this.mode === 'rtc' ? this.video : this.canvas).style.display = '';
    this.msg.style.display = 'none';
  }

  /** Asks the server for the relay stream / a keyframe again (idempotent for a known watcher). */
  private askRelay(): void {
    void this.c.rpc.call('liveStart', { player: this.playerId, transport: 'relay' });
  }

  private startRelay(): void {
    this.mode = 'relay';
    this.noFrame = 0;
    this.setBadge('relay');
    this.showMessage(t('live.waiting'));
    const p = this.ans.params;
    this.abr = new AbrController({ min: p.minBitrate, max: p.bitrate });
    this.relay = new LiveWatcher(this.sid, this.canvas, {
      stats: (s) => this.renderRelayStats(s),
      needKey: () => this.askRelay(),
      firstFrame: () => this.firstFrame(),
    });
    this.abrTimer = setInterval(() => this.abrTick(), 1000);
  }

  /** WebRTC did not work (or is unavailable): tell the server and continue as a relay watcher. */
  private startRelayAfterFallback(notify: boolean): void {
    if (notify) this.c.rtcSend(this.sid, this.playerId, { t: 'fallback' });
    this.stopRtc();
    this.startRelay();
    this.c.toast.show(t('live.rtc.fallback', { name: this.name }), 'info');
  }

  private startRtc(): void {
    this.mode = 'rtc';
    this.setBadge('rtc');
    this.showMessage(t('live.rtc.connecting'));
    const a = this.ans;
    const timeoutMs = this.c.info.live.rtcTimeoutSeconds * 1000;
    this.rtc = new RtcWatcher(
      this.video,
      a.iceServers ?? [],
      a.iceTransportPolicy ?? 'all',
      timeoutMs,
      {
        stats: (s) => this.renderRtcStats(s),
        connected: () => this.firstFrame(),
        failed: (reason) => this.rtcFailed(reason),
      },
      (m) => this.c.rtcSend(this.sid, this.playerId, m),
    );
  }

  private rtcFailed(reason: 'timeout' | 'failed' | 'closed'): void {
    if (this.disposed || this.mode !== 'rtc') return;
    this.rtc = null;
    if (this.ans.transport === 'auto') return this.startRelayAfterFallback(true);
    // forced WebRTC: no fallback, show why
    this.showError(reason === 'timeout' ? t('live.rtc.timeout') : t('live.rtc.failed'));
  }

  private stopRtc(): void {
    this.rtc?.stop();
    this.rtc = null;
    this.video.srcObject = null;
  }

  // ---- inputs from the tab ----------------------------------------------------------------------------

  onFrame(f: LiveFrame): void {
    if (this.mode === 'relay') this.relay?.push(f);
  }

  onSignal(m: Signal): void {
    if (m.t === 'fallback') {
      // the server moved this watcher to the relay (signaling budget spent)
      if (this.mode === 'rtc') {
        this.stopRtc();
        this.startRelay();
      }
      return;
    }
    if (this.mode === 'rtc') void this.rtc?.signal(m);
  }

  /** `captured` / `failed` event of a recording started here. */
  onCaptureEvent(rid: string): void {
    if (this.rec?.rid !== rid) return;
    this.setRecording(null);
  }

  setFocused(on: boolean, inStrip: boolean): void {
    this.el.classList.toggle('big', on);
    this.el.classList.toggle('strip', inStrip);
    setBtnIcon(this.focusBtn, on ? 'minimize' : 'maximize', 16);
    tip(this.focusBtn, on ? t('live.unfocus') : t('live.focus'));
  }

  // ---- stats ------------------------------------------------------------------------------------------

  private item(k: I18nKey, v: string): HTMLElement {
    return h('span', null, t(k), h('b', null, v));
  }

  private renderRelayStats(s: { fps: number; kbps: number; latencyMs: number; drops: number; width: number; height: number; codec: string }): void {
    clear(this.statsEl);
    this.statsEl.append(
      this.item('live.fps', String(s.fps)),
      this.item('live.kbps', String(s.kbps)),
      this.item('live.latency', `${s.latencyMs} ms`),
      this.item('live.drops', String(s.drops)),
      ...(this.abr ? [this.item('live.target', `${Math.round(this.abr.target / 1000)}`)] : []),
      h('span', { class: 'grow' }),
      h('span', null, s.width ? `${s.width}x${s.height} ${s.codec}` : ''),
    );
  }

  private renderRtcStats(s: { fps: number; kbps: number; rttMs: number; lost: number; width: number; height: number }): void {
    clear(this.statsEl);
    this.statsEl.append(
      this.item('live.fps', String(s.fps)),
      this.item('live.kbps', String(s.kbps)),
      this.item('live.rtt', s.rttMs >= 0 ? `${s.rttMs} ms` : '-'),
      this.item('live.lost', String(s.lost)),
      h('span', { class: 'grow' }),
      h('span', null, s.width ? `${s.width}x${s.height}` : ''),
    );
  }

  // ---- adaptive bitrate (relay only) ------------------------------------------------------------------

  private abrTick(): void {
    const w = this.relay;
    const abr = this.abr;
    if (!w || !abr || this.mode !== 'relay') return;
    if (this.noFrame >= 0) {
      // nothing drawn yet: ask again now and then, and say so instead of spinning forever
      this.noFrame++;
      if (this.noFrame % NO_FRAME_ASK_S === 0) this.askRelay();
      if (this.noFrame === NO_FRAME_WARN_S) this.showMessage(t('live.noFrames'), true);
    }
    const now = performance.now();
    const smp = w.takeAbrSample();
    const next = abr.step({ now, frames: smp.frames, skips: smp.skips, drifts: smp.drifts });
    if (next !== null || abr.refreshDue(now)) {
      abr.markSent(now);
      this.c.rpc.notify('liveRate', { player: this.playerId, bitrate: abr.target });
    }
  }

  // ---- buttons ----------------------------------------------------------------------------------------

  /** A quality choice: 1080p and 60 fps load the watched player, so they are asked about first. */
  private async pick(p: { height?: number; fps?: number }): Promise<void> {
    if ((p.height ?? 0) >= HEAVY_HEIGHT || (p.fps ?? 0) >= HEAVY_FPS) {
      const yes = await this.c.confirm({
        title: t('live.heavyTitle', { what: p.height !== undefined ? `${p.height}p` : `${p.fps} FPS` }),
        text: this.heavyText(),
        confirm: t('live.heavyYes'),
        icon: 'alert-triangle',
        tone: 'warn',
      });
      if (this.disposed) return;
      if (!yes) return this.showQuality();
    }
    await this.sendParams();
  }

  /** What the picked combination costs (the selectors already show it). */
  private heavyText(): string {
    const height = Number(this.heightSeg.value);
    const fps = Number(this.fpsSeg.value);
    const both = height >= HEAVY_HEIGHT && fps >= HEAVY_FPS;
    const main = t(both ? 'live.heavyBoth' : height >= HEAVY_HEIGHT ? 'live.heavyHeight' : 'live.heavyFps', { name: this.name });
    return this.mode === 'relay' ? `${main} ${t('live.heavyRelay')}` : main;
  }

  /** The selectors show what the session runs at. */
  private showQuality(): void {
    this.heightSeg.set(String(this.ans.params.height));
    this.fpsSeg.set(String(this.ans.params.fps));
  }

  private async sendParams(): Promise<void> {
    const r = await this.c.rpc.call('liveParams', { player: this.playerId, height: Number(this.heightSeg.value), fps: Number(this.fpsSeg.value) });
    if (!r.ok) {
      this.showQuality();
      return this.c.toast.show(errText(r.error), 'err');
    }
    this.applyParams(r.data as LiveQuality);
  }

  /** What the shared session runs at now: the server's answer, or a change made by another watcher. */
  applyParams(d: LiveQuality): void {
    Object.assign(this.ans.params, { height: d.height, fps: d.fps, bitrate: d.bitrate });
    this.showQuality();
    this.abr?.setMax(d.bitrate);
  }

  private async screenshot(): Promise<void> {
    const r = await this.c.rpc.call('capture', { player: this.playerId, kind: 'image', options: { quality: 'high' }, reason: 'live view' });
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    this.c.toast.show(t('toast.requested', { kind: t('kind.image'), name: this.name }), 'info');
  }

  private setRecording(state: { rid: string; since: number; stopping: boolean } | null): void {
    this.rec = state;
    if (this.recTimer) clearInterval(this.recTimer);
    this.recTimer = null;
    this.updateRecButton();
    if (state) this.recTimer = setInterval(() => this.updateRecButton(), 500);
  }

  private updateRecButton(): void {
    const b = this.recBtn;
    if (!b) return;
    const r = this.rec;
    const time = r ? mmss(performance.now() - r.since) : '';
    b.classList.toggle('rec-on', !!r);
    b.style.color = r ? '' : 'var(--red)';
    setDisabled(b, !!r?.stopping);
    setBtnIcon(b, r ? 'square-filled' : 'circle-filled', 16);
    tip(b, !r ? t('live.record') : r.stopping ? t('live.saving') : t('live.recordStop', { time }));
    this.recChip.classList.toggle('on', !!r);
    const label = this.recChip.lastElementChild;
    if (label) label.textContent = `${t('live.rec')} ${time}`;
  }

  private async toggleRecord(): Promise<void> {
    const r = this.rec;
    if (r) {
      if (r.stopping) return;
      r.stopping = true;
      this.updateRecButton();
      const a = await this.c.rpc.call('captureStop', { player: this.playerId });
      if (!a.ok) {
        // nothing to stop (it already ended): the captured / failed event resets the button; if it never comes, do it now
        this.setRecording(null);
        this.c.toast.show(errText(a.error), 'err');
      }
      return;
    }
    const rid = newRid();
    this.setRecording({ rid, since: performance.now(), stopping: false });
    const a = await this.c.rpc.call('liveRecord', { player: this.playerId }, rid);
    if (!a.ok) {
      this.setRecording(null);
      return this.c.toast.show(errText(a.error), 'err');
    }
    this.c.toast.show(t('live.recording', { name: this.name }), 'info');
  }

  /** Stops everything this tile runs (timers, decoder, peer connection). The server side is the caller's business. */
  dispose(): void {
    this.disposed = true;
    if (this.abrTimer) clearInterval(this.abrTimer);
    this.abrTimer = null;
    if (this.recTimer) clearInterval(this.recTimer);
    this.recTimer = null;
    this.relay?.stop();
    this.relay = null;
    this.stopRtc();
  }
}
