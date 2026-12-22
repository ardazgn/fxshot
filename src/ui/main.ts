// NUI entry. No work at load except feature probing and the `fxshot_ready` announcement; no idle rAF loop.
import type { Capabilities, NuiCaptureMessage, NuiMessage, NuiResultBody } from '../shared/protocol';
import { captureImage, captureReplay, captureVideo } from './capture';
import type { CaptureEnv } from './capture';
import { supportedLiveCodecs, webCodecsAvailable } from './encoder';
import { GameView } from './gameview';
import { LiveSender } from './live';
import { IMAGE_MIMES, blobHonoursMime, supportedVideoMimes } from './mime';
import { createPanel } from './panel';
import { ReplayRecorder } from './replay';

function parentName(): string {
  const g = (window as unknown as { GetParentResourceName?: () => string }).GetParentResourceName;
  return typeof g === 'function' ? g() : 'fxshot';
}

async function post(name: string, body: unknown): Promise<void> {
  try {
    await fetch(`https://${parentName()}/${name}`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) {
    console.warn('[fxshot] callback failed', name, e);
  }
}

let view: GameView | null = null;
let imageMimes: string[] = ['image/png'];
let activeId: string | null = null;
let stopper: (() => void) | null = null;

function getView(): GameView | null {
  if (view && view.lost) view = null;
  if (!view) view = GameView.create();
  return view;
}

// 9.3 replay buffer: its own GameView (own WebGL context) when possible, else the main one.
const replay = new ReplayRecorder({
  createView: () => GameView.create(),
  sharedView: getView,
  busy: () => activeId !== null,
});
// 9.4 live view, player side (own GameView, created per session)
const live = new LiveSender({ createView: () => GameView.create(), post });
let replayActive = false;
let lastConfig = '';

// 9.6 admin panel overlay (DOM is only built when the first open message arrives)
const panel = createPanel(post);

const env: CaptureEnv = {
  view: getView,
  imageMimes: () => imageMimes,
  grabbed: (id) => void post('fxshot_grabbed', { id }),
  cx: (id) => ({ id, post }),
  setStopper: (fn) => {
    stopper = fn;
  },
  replay: () => replay,
};

async function probeImageMimes(): Promise<string[]> {
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  c.getContext('2d')?.fillRect(0, 0, 1, 1);
  const out: string[] = [];
  for (const m of IMAGE_MIMES) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, m, 0.9));
    if (blob && blobHonoursMime(m, blob.type)) out.push(m);
  }
  return out.length ? out : ['image/png'];
}

async function announce(): Promise<void> {
  let webgl2 = false;
  try {
    webgl2 = !!document.createElement('canvas').getContext('webgl2');
  } catch {
    /* no webgl2 */
  }
  try {
    imageMimes = await probeImageMimes();
  } catch {
    /* keep default */
  }
  const caps: Capabilities = {
    webgl2,
    bindPath: view?.path ?? null,
    imageMimes,
    videoMimes: typeof MediaRecorder === 'undefined' ? [] : supportedVideoMimes((m) => MediaRecorder.isTypeSupported(m)),
    cef: navigator.userAgent,
    webcodecs: webCodecsAvailable(),
    liveCodecs: await supportedLiveCodecs().catch(() => []),
  };
  await post('fxshot_ready', { caps });
}

/** Replays use the replay buffer, not the main view, so they do not occupy `activeId` (the shared view keeps recording). */
async function handleReplay(msg: NuiCaptureMessage): Promise<void> {
  if (replayActive || activeId) {
    await post('fxshot_result', { id: msg.id, ok: false, error: 'busy' } satisfies NuiResultBody);
    return;
  }
  replayActive = true;
  let result: NuiResultBody;
  try {
    result = await captureReplay(msg, env);
  } catch (e) {
    console.warn('[fxshot] replay failed', e);
    result = { id: msg.id, ok: false, error: 'capture_failed' };
  } finally {
    replayActive = false;
    stopper = null;
  }
  await post('fxshot_result', result);
}

async function handleCapture(msg: NuiCaptureMessage): Promise<void> {
  if (replayActive) {
    await post('fxshot_result', { id: msg.id, ok: false, error: 'busy' } satisfies NuiResultBody);
    return;
  }
  if (activeId) {
    await post('fxshot_result', { id: msg.id, ok: false, error: 'busy' } satisfies NuiResultBody);
    return;
  }
  activeId = msg.id;
  let result: NuiResultBody;
  try {
    result = msg.kind === 'video' ? await captureVideo(msg, env) : await captureImage(msg, env);
  } catch (e) {
    console.warn('[fxshot] capture failed', e);
    result = { id: msg.id, ok: false, error: 'capture_failed' };
  } finally {
    activeId = null;
    stopper = null;
  }
  await post('fxshot_result', result);
  // Tell the client which bind path ended up working (it only learns capabilities from fxshot_ready).
  if (view?.path && result.ok) void announce();
}

window.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as NuiMessage | null;
  if (!m || typeof m !== 'object' || typeof (m as { type?: unknown }).type !== 'string') return;
  if (m.type === 'capture') {
    if (typeof m.id !== 'string') return;
    if (m.kind === 'image' || m.kind === 'video') void handleCapture(m);
    else if (m.kind === 'replay') void handleReplay(m);
  } else if (m.type === 'stop') {
    if ((m.id === activeId || (replayActive && typeof m.id === 'string')) && stopper) stopper();
  } else if (m.type === 'config') {
    // sent again after every fxshot_ready: identical settings must not restart the buffer
    const j = JSON.stringify(m.settings ?? null);
    if (j === lastConfig || !m.settings) return;
    lastConfig = j;
    replay.configure(m.settings.replay, m.settings.watermark);
  } else if (m.type === 'live') {
    if (typeof m.sid === 'string') live.handle(m);
  } else if (m.type === 'rtc') {
    if (typeof m.sid === 'string' && typeof m.peer === 'string') live.signal(m);
  } else if (m.type === 'panel') {
    if (typeof m.ev === 'string') panel.handle(m);
  }
});

void announce();
