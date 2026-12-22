// FiveM client entry: wires the pure controller/api to natives, NUI callbacks, exports and net events.
import { createApi, shouldAliasCompat } from './api';
import { exactResourceState, listResourceNames } from '../shared/compat';
import { CaptureController } from './controller';
import type { ControllerDeps } from './controller';
import type { NuiMessage } from '../shared/protocol';
import { EmbedBridge } from './embed';
import { PanelBridge } from './panel';

const RESOURCE = GetCurrentResourceName();
const log = (m: string) => console.log(`[fxshot] ${m}`);
const warn = (m: string) => console.warn(`[fxshot] ${m}`);

let hudTick: number | null = null;
let idCounter = 0;

const deps: ControllerDeps = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  sendNui: (msg: NuiMessage) => {
    SendNuiMessage(JSON.stringify(msg));
  },
  startHudHide: () => {
    if (hudTick !== null) return;
    hudTick = setTick(() => {
      HideHudAndRadarThisFrame();
      ThefeedHideThisFrame();
    });
  },
  stopHudHide: () => {
    if (hudTick === null) return;
    clearTick(hudTick);
    hudTick = null;
  },
  waitFrames: (n, cb) => {
    let left = n;
    const t = setTick(() => {
      left -= 1;
      if (left <= 0) {
        clearTick(t);
        cb();
      }
    });
  },
  screen: () => {
    const [width, height] = GetActiveScreenResolution();
    return { width, height };
  },
  serverEndpoint: () => GetCurrentServerEndpoint(),
  forwardChunk: (bps, c) => {
    TriggerLatentServerEvent('fxshot:chunk', bps, c.token, c.index, c.total, c.size, c.mime, c.data, c.meta);
  },
  forwardSPiece: (bps, token, seq, offset, data) => {
    TriggerLatentServerEvent('fxshot:spiece', bps, token, seq, offset, data);
  },
  forwardLiveFrame: (frame, bps) => {
    TriggerLatentServerEvent('fxshot:lframe', bps, frame);
  },
  forwardRtc: (sid, peer, msg, role) => {
    emitNet('fxshot:rtc', sid, peer, msg, role);
  },
  log,
  forwardSEnd: (token, pieces, size, mime, meta) => {
    emitNet('fxshot:send', token, pieces, size, mime, meta);
  },
  failServer: (token, code) => {
    emitNet('fxshot:fail', token, code);
  },
  genId: () => `c${++idCounter}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`,
  warn,
};

const controller = new CaptureController(deps);
const api = createApi(controller, warn);

// NUI -> client callbacks. Always answer `{}`; handler errors never propagate into the NUI fetch.
function nuiCallback(name: string, handler: (data: any) => void): void {
  RegisterNuiCallbackType(name);
  on('__cfx_nui:' + name, (data: unknown, cb: (r: unknown) => void) => {
    try {
      cb({});
    } catch (_) {
      /* ignore */
    }
    try {
      handler(data);
    } catch (e) {
      warn(`${name} handler failed: ${String(e)}`);
    }
  });
}
nuiCallback('fxshot_ready', (d) => controller.onReady(d && d.caps));
nuiCallback('fxshot_grabbed', (d) => controller.onGrabbed(d));
nuiCallback('fxshot_chunk', (d) => controller.onChunk(d));
nuiCallback('fxshot_spiece', (d) => controller.onSPiece(d));
nuiCallback('fxshot_send', (d) => controller.onSEnd(d));
nuiCallback('fxshot_result', (d) => controller.onResult(d));
nuiCallback('fxshot_live', (d) => controller.onLive(d));
nuiCallback('fxshot_rtc', (d) => controller.onRtcOut(d));

// 9.6 admin panel: overlay in the same NUI page. While it is open the pause menu keys are swallowed so ESC only
// closes the panel.
let blockTick: number | null = null;
const panel = new PanelBridge({
  sendNui: deps.sendNui,
  setFocus: (on) => {
    SetNuiFocus(on, on);
    if (on) SetNuiFocusKeepInput(false);
  },
  emitServer: (op, rid, args) => emitNet('fxshot:panel', op, rid, args),
  blockControls: (on) => {
    if (on && blockTick === null) {
      blockTick = setTick(() => {
        DisableControlAction(0, 200, true);
        DisableControlAction(0, 322, true);
      });
    } else if (!on && blockTick !== null) {
      clearTick(blockTick);
      blockTick = null;
    }
  },
  setTimeout: (fn, ms) => setTimeout(fn, ms),
});
nuiCallback('fxshot_panel', (d) => panel.onNui(d));
onNet('fxshot:panel:open', (payload: unknown) => panel.onOpen(payload));

// Live view embedded in another resource's NUI (dist/embed.html). The poll callback is answered later, so it does not
// go through nuiCallback().
const embed = new EmbedBridge({
  emitServer: (op, rid, args) => emitNet('fxshot:panel', op, rid, args),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});
nuiCallback('fxshot_embed', (d) => embed.onCall(d));
RegisterNuiCallbackType('fxshot_embed_poll');
on('__cfx_nui:fxshot_embed_poll', (data: unknown, cb: (r: unknown) => void) => {
  embed.onPoll(data, (events) => {
    try {
      cb(events);
    } catch (_) {
      /* the page is gone */
    }
  });
});

onNet('fxshot:panel:res', (rid: unknown, result: unknown) => {
  if (!embed.onRes(rid, result)) panel.onRes(rid, result);
});
onNet('fxshot:panel:ev', (name: unknown, data: unknown) => {
  embed.onEv(name, data);
  panel.onEv(name, data);
});
onNet('fxshot:panel:media', (rid: unknown, seq: unknown, offset: unknown, total: unknown, mime: unknown, data: unknown) =>
  panel.onMedia(rid, seq, offset, total, mime, data),
);
onNet('fxshot:lframe', (frame: unknown) => {
  embed.onLiveFrame(frame);
  panel.onLiveFrame(frame);
});
on('onResourceStop', (name: string) => {
  if (name === RESOURCE && panel.open) SetNuiFocus(false, false);
});

// Server -> client
onNet('fxshot:req', (raw: unknown) => controller.handleServerRequest(raw));
onNet('fxshot:cfg', (raw: unknown) => controller.handleConfig(raw));
onNet('fxshot:stop', (raw: unknown) => controller.handleStop(raw));
// 9.10 signaling: the last argument says which role this client plays in the pair (player = offerer, watcher = admin).
onNet('fxshot:rtc', (sid: unknown, peer: unknown, msg: unknown, role: unknown) => {
  if (role === 'player') controller.handleRtc(sid, peer, msg);
  else if (role === 'watcher' && !embed.onRtc(sid, peer, msg)) panel.onRtc(sid, peer, msg);
});
onNet('fxshot:live', (raw: unknown) => controller.handleLive(raw));
// The server also pushes on playerJoining, but client scripts often start much later than that: ask once.
emitNet('fxshot:cfgRequest');

// Exports. The compat ones keep screenshot-basic's exact signatures.
const exported: Record<string, Function> = {
  requestScreenshot: api.requestScreenshot,
  requestScreenshotUpload: api.requestScreenshotUpload,
  screenshot: api.screenshot,
  clip: api.clip,
  startRecording: api.startRecording,
  stopRecording: api.stopRecording,
  getCapabilities: api.getCapabilities,
};
// Use the global `exports()` explicitly so a bundler wrapper can never shadow it.
const fxExports = (globalThis as unknown as { exports: (name: string, fn: Function) => void }).exports;
for (const name of Object.keys(exported)) fxExports(name, exported[name]!);

// `provide` alone does not route `exports['screenshot-basic']:x()`; answer the export event ourselves.
// GetResourceState follows `provide`, so without a real screenshot-basic it would report fxshot's own state.
const sbState = exactResourceState(
  'screenshot-basic',
  listResourceNames(GetNumResources(), (i) => GetResourceByFindIndex(i)),
  (n) => GetResourceState(n),
);
if (shouldAliasCompat(RESOURCE, sbState)) {
  for (const name of ['requestScreenshot', 'requestScreenshotUpload']) {
    on(`__cfx_export_screenshot-basic_${name}`, (setCB: (fn: Function) => void) => setCB(exported[name]!));
  }
} else if (RESOURCE !== 'screenshot-basic') {
  warn(
    `resource 'screenshot-basic' is ${sbState}: not taking over its client exports. Stop/remove it so fxshot can replace it.`,
  );
}

log('client ready');
