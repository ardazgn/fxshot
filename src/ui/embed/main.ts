// Embedded live view: `<iframe src="https://cfx-nui-fxshot/dist/embed.html?player=12">` in another resource's NUI.
// GLUE CODE (DOM, fetch). The long poll's other end is src/client/embed.ts; address and messages: embedparams.ts.
import { AbrController } from '../../shared/abr';
import { parseEmbedCommand, parseEmbedQuery } from '../../shared/embedparams';
import type { PanelResult } from '../../shared/panelops';
import type { LiveFrame } from '../../shared/protocol';
import type { Signal } from '../../shared/signaling';
import { errText, setLocale, t } from '../i18n';
import type { TileAnswer } from '../panel/livetile';
import { LiveWatcher, liveSupported } from '../panel/livewatch';
import { RtcWatcher, rtcSupported } from '../panel/rtcwatch';

type State = 'idle' | 'connecting' | 'playing' | 'paused' | 'ended' | 'error';
type Answer = TileAnswer & { locale?: string; rtcTimeoutSeconds?: number };
interface Ev {
  ev: string;
  rid?: string;
  result?: PanelResult;
  data?: Record<string, unknown>;
}

/** GetParentResourceName() would name the embedding resource here, so take ours from the address. */
const resource = location.hostname.replace(/^cfx-nui-/, '') || 'fxshot';
const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
const want = parseEmbedQuery(location.search);
const $ = <T extends HTMLElement>(x: string) => document.getElementById(x) as T;
const video = $<HTMLVideoElement>('v');
const canvas = $<HTMLCanvasElement>('c');
const msgEl = $('msg');
const statsEl = $('stats');
document.documentElement.style.setProperty('--fit', want.fit);
statsEl.style.display = want.stats ? 'block' : 'none';

const url = (name: string) => `https://${resource}/${name}`;
const post = (name: string, body: unknown): Promise<unknown> => fetch(url(name), { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());

let state: State = 'idle';
/** the embedding page wants a picture (hidden iframes pause, but keep this) */
let playing = want.player !== null;
let visible = true;
/** the client answered: fxshot is running and knows this page */
let linked = false;
let ans: Answer | null = null;
let mode: 'relay' | 'rtc' = 'relay';
let relay: LiveWatcher | null = null;
let rtc: RtcWatcher | null = null;
let abr: AbrController | null = null;
let abrTimer: ReturnType<typeof setInterval> | null = null;
let noFrame = 0;
/** counts starts and stops, so that a late answer cannot revive an old one */
let gen = 0;
let early: Ev[] = [];

function tell(event: string, data: Record<string, unknown> = {}): void {
  if (window.parent !== window) window.parent.postMessage({ type: 'fxshot', event, player: want.player, ...data }, '*');
}

function setState(s: State, text = '', extra: Record<string, unknown> = {}): void {
  state = s;
  msgEl.textContent = text;
  msgEl.style.display = s === 'playing' ? 'none' : 'flex';
  video.style.display = s === 'playing' && mode === 'rtc' ? 'block' : 'none';
  canvas.style.display = s === 'playing' && mode === 'relay' ? 'block' : 'none';
  if (s !== 'playing') statsEl.textContent = '';
  tell('state', { state: s, ...(s === 'playing' ? { transport: mode } : {}), ...extra });
}

// ---- requests -------------------------------------------------------------------------------------------

let ridCount = 0;
const waiting = new Map<string, (r: PanelResult) => void>();
function call(op: string, args: Record<string, unknown> = {}): Promise<PanelResult> {
  const rid = (++ridCount).toString(36);
  return new Promise((resolve) => {
    const done = (r: PanelResult) => {
      clearTimeout(timer);
      waiting.delete(rid);
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, error: 'timeout' }), 15_000);
    waiting.set(rid, done);
    void post('fxshot_embed', { id, op, rid, args: { player: want.player, ...args } }).catch(() => done({ ok: false, error: 'timeout' }));
  });
}
const signal = (msg: Signal) => {
  if (ans) void post('fxshot_rtc', { sid: ans.sid, peer: ans.player, msg, role: 'watcher' }).catch(() => undefined);
};

// ---- picture --------------------------------------------------------------------------------------------

function teardown(): void {
  gen++;
  if (abrTimer) clearInterval(abrTimer);
  abrTimer = null;
  relay?.stop();
  rtc?.stop();
  relay = rtc = abr = null;
  ans = null;
  early = [];
}

function stats(s: { fps: number; kbps: number; width: number; height: number }): void {
  if (state !== 'playing') return;
  statsEl.textContent = `${s.width}x${s.height} · ${s.fps} FPS · ${s.kbps} kbit/s`;
  tell('stats', { fps: s.fps, kbps: s.kbps, width: s.width, height: s.height });
}

function startRelay(a: Answer): void {
  if (!liveSupported()) return setState('error', t('live.unsupported'), { error: 'unsupported' });
  mode = 'relay';
  noFrame = 0;
  setState('connecting', t('live.waiting'));
  const ask = () => void call('liveStart', { transport: 'relay' });
  abr = new AbrController({ min: a.params.minBitrate, max: a.params.bitrate });
  relay = new LiveWatcher(a.sid, canvas, {
    stats,
    needKey: ask,
    firstFrame: () => {
      noFrame = -1;
      setState('playing');
    },
  });
  abrTimer = setInterval(() => {
    if (!relay || !abr) return;
    if (noFrame >= 0 && ++noFrame % 4 === 0) {
      ask();
      if (noFrame === 12) setState('connecting', t('live.noFrames'));
    }
    const now = performance.now();
    const next = abr.step({ now, ...relay.takeAbrSample() });
    if (next !== null || abr.refreshDue(now)) {
      abr.markSent(now);
      void call('liveRate', { bitrate: abr.target });
    }
  }, 1000);
}

function startRtc(a: Answer): void {
  mode = 'rtc';
  setState('connecting', t('live.rtc.connecting'));
  rtc = new RtcWatcher(
    video,
    a.iceServers ?? [],
    a.iceTransportPolicy ?? 'all',
    (a.rtcTimeoutSeconds ?? 6) * 1000,
    {
      stats,
      connected: () => setState('playing'),
      failed: (reason) => {
        rtc = null;
        if (a.transport !== 'auto') return setState('error', t(reason === 'timeout' ? 'live.rtc.timeout' : 'live.rtc.failed'), { error: 'rtc_failed' });
        signal({ t: 'fallback' });
        startRelay(a);
      },
    },
    signal,
  );
}

async function start(): Promise<void> {
  if (!linked || want.player === null || !playing || !visible || state === 'connecting' || state === 'playing') return;
  teardown();
  const g = gen;
  setState('connecting', t('live.waiting'));
  const canRtc = rtcSupported();
  const transport = !liveSupported() ? 'webrtc' : !canRtc ? 'relay' : want.transport;
  const r = await call('liveStart', transport ? { transport } : {});
  if (g !== gen) return;
  if (!r.ok) return setState('error', errText(r.error), { error: r.error });
  const a = r.data as Answer;
  setLocale(a.locale);
  ans = a;
  if (a.transport === 'relay') startRelay(a);
  else startRtc(a);
  const kept = early;
  early = [];
  for (const e of kept) onEvent(e);
  void quality();
}

/** Applies the wanted size and frame rate; the session is shared, so the last choice counts for all watchers. */
async function quality(): Promise<void> {
  if (!ans || (want.height === undefined && want.fps === undefined)) return;
  if (want.height === (ans.params.height as number) && want.fps === ans.params.fps) return;
  const r = await call('liveParams', { ...(want.height !== undefined ? { height: want.height } : {}), ...(want.fps !== undefined ? { fps: want.fps } : {}) });
  if (r.ok) applied(r.data as Record<string, unknown>);
}

function applied(d: Record<string, unknown>): void {
  if (!ans) return;
  Object.assign(ans.params, { height: d.height, fps: d.fps, bitrate: d.bitrate });
  if (typeof d.bitrate === 'number') abr?.setMax(d.bitrate);
  tell('quality', { height: d.height, fps: d.fps });
}

function stop(s: State, text = ''): void {
  const running = state === 'connecting' || state === 'playing';
  if (running) void call('liveStop');
  teardown();
  setState(s, text);
}

// ---- events from the client -----------------------------------------------------------------------------

function onEvent(e: Ev): void {
  if (e.ev === 'res') return waiting.get(e.rid ?? '')?.(e.result ?? { ok: false, error: 'timeout' });
  if (e.ev === 'hello') {
    linked = true;
    if (state === 'connecting' || state === 'playing') teardown();
    if (state !== 'paused') setState('idle');
    tell('ready');
    return void start();
  }
  if (!e.data) return;
  if (e.ev === 'liveEnded') {
    teardown();
    const reason = String(e.data.reason);
    playing = false;
    return setState('ended', t('live.embedEnded'), { reason });
  }
  if (!ans) {
    // the offer or the first keyframe may beat the liveStart answer
    if (state === 'connecting' && early.length < 60) early.push(e);
    return;
  }
  if (e.ev === 'liveParams') return applied(e.data);
  if (e.ev === 'lframe') return relay?.push(e.data as unknown as LiveFrame);
  if (e.ev === 'rtc' && e.data.sid === ans.sid) {
    const m = e.data.msg as Signal;
    if (m.t !== 'fallback') return void rtc?.signal(m);
    if (mode === 'rtc') {
      rtc?.stop();
      rtc = null;
      startRelay(ans);
    }
  }
}

async function pollLoop(): Promise<void> {
  for (;;) {
    let events: unknown;
    try {
      events = await post('fxshot_embed_poll', { id });
    } catch {
      // fxshot is stopped or restarting; the next hello starts again
      linked = false;
      if (state === 'connecting' || state === 'playing') {
        teardown();
        setState('error', errText('timeout'), { error: 'timeout' });
      }
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (Array.isArray(events)) for (const e of events as Ev[]) onEvent(e);
  }
}

window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const m = parseEmbedCommand(e.data);
  if (!m) return;
  if (m.type === 'stop') {
    playing = false;
    return stop('idle');
  }
  if (m.height !== undefined) want.height = m.height;
  if (m.fps !== undefined) want.fps = m.fps;
  if (m.type === 'quality') return void quality();
  if (m.player !== undefined && m.player !== want.player) {
    stop('idle');
    want.player = m.player;
  }
  playing = true;
  if (state === 'connecting' || state === 'playing') void quality();
  else void start();
});
// keys pressed while the iframe has the focus would be lost for the panel (ESC closes most of them)
window.addEventListener('keydown', (e) => tell('key', { key: e.key }));
window.addEventListener('pagehide', () => navigator.sendBeacon?.(url('fxshot_embed'), JSON.stringify({ id, op: 'bye' })));

// Panels usually hide with display:none instead of removing the iframe: do not stream to nobody.
let hideTimer: ReturnType<typeof setTimeout> | null = null;
new IntersectionObserver((list) => {
  const now = list[list.length - 1]!.isIntersecting;
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
  if (now) {
    visible = true;
    void start();
  } else
    hideTimer = setTimeout(() => {
      visible = false;
      if (state === 'connecting' || state === 'playing') stop('paused');
    }, 1000);
}).observe(document.documentElement);

setLocale(navigator.language.slice(0, 2));
setState('idle');
void pollLoop();
