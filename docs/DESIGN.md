# fxshot internal design (contract for implementers)

English, for implementers.
This file is the contract between the shared, server, client and NUI parts. If you must deviate, write it
down in the "Deviations" section at the bottom.

## 0. Ground rules

- License MIT, author "Arda Özgün". **Do not copy code** from itschip/screencapture (AGPL) or
  get-wrecked/fivem (GPL). citizenfx/screenshot-basic (MIT) may be read; write our own code anyway.
- No runtime dependencies on the server (no Koa, no formidable, no uuid). Dev dependencies are fine.
  The built `dist/` is committed so server owners need no yarn/webpack/npm.
- TypeScript everywhere, `strict`. Build with esbuild (`scripts/build.mjs`). Tests with vitest.
- Targets: client script = FiveM client JS runtime (V8, `es2020`); server = FXServer Node (`node16`; do not
  rely on global `fetch`, use `node:https`/`node:http`); NUI = Chromium 103 and 144 (`chrome103`).
- Never pass large data (base64 images/videos) through Lua-visible events except where screenshot-basic
  compatibility requires a data URI in a callback.
- Code comments and identifiers in English.

## 1. Layout

```
fxshot/
  fxmanifest.lua
  config.json                 server-only (NOT in `files`), read with LoadResourceFile
  dist/client.js  dist/server.js  dist/ui.html (JS inlined)
  src/shared/*.ts             pure logic, no FiveM globals, 100% unit tested
  src/server/*.ts
  src/client/*.ts
  src/ui/*.ts  src/ui/index.html
  src/types/fivem.d.ts        minimal ambient declarations if @citizenfx typings are insufficient
  tests/*.test.ts
  scripts/build.mjs  scripts/package.mjs
```

fxmanifest.lua:

```lua
fx_version 'cerulean'
game 'gta5'
name 'fxshot'
author 'Arda Özgün'
description 'Screenshots and short clips for FiveM. Drop-in replacement for screenshot-basic.'
version '0.1.0'
license 'MIT'
repository 'https://github.com/ardazgn/fxshot'

provide 'screenshot-basic'

client_script 'dist/client.js'
server_script 'dist/server.js'
ui_page 'dist/ui.html'
files { 'dist/ui.html' }
```

## 2. config.json (server only)

```json
{
  "saveDir": "captures",
  "compatFileNameRoot": "captures",
  "maxImageBytes": 15728640,
  "maxVideoBytes": 52428800,
  "maxClipSeconds": 30,
  "maxFps": 60,
  "maxVideoHeight": 1080,
  "defaultClip": { "duration": 10, "fps": 30, "height": 1080, "maxBytes": 18874368, "quality": "high" },
  "defaultImage": { "encoding": "png", "quality": 0.92 },
  "requestTimeoutSeconds": 20,
  "rateLimit": { "imagesPerMinute": 6, "clipsPerMinute": 2, "maxPendingGlobal": 32 },
  "upload": { "mode": "auto", "chunkBytes": 819200, "latentBytesPerSecond": 1048576 },
  "targets": {
    "reports": { "type": "discord", "webhook": "convar:fxshot_webhook_reports", "maxBytes": 20971520 },
    "archive": { "type": "http", "url": "convar:fxshot_http_archive", "field": "file", "headers": {} }
  },
  "commands": { "enabled": true, "screenshot": "fxshot", "clip": "fxclip", "defaultTarget": "disk" },
  "compat": { "aliasScreenshotBasicExports": true }
}
```

- Any string value `convar:<name>` is replaced by `GetConvar(name, '')` at load time (so secrets live in
  server.cfg, not in the file). Empty after resolution ⇒ target disabled, warn once.
- Missing keys fall back to these defaults (merge in `shared/config.ts`, tested). Invalid values are clamped and
  warned, never crash.
- `upload.mode`: `"http"` (chunked HTTP only), `"latent"` (latent events only), `"auto"` (HTTP, fall back to
  latent on network error of the first chunk). The NUI skips HTTP up front when the chunk URL would be blocked as
  mixed content (https NUI page -> http non-loopback host), see Deviations.

## 3. Shared modules (src/shared) — all pure, all tested

| Module | Exports (indicative) |
|---|---|
| `config.ts` | `DEFAULT_CONFIG`, `mergeConfig(raw: unknown, getConvar) → { config, warnings[] }` |
| `options.ts` | `normalizeImageOptions(input, limits) → ImageOptions`, `normalizeVideoOptions(input, limits) → VideoOptions`, `encodingToMime`, `mimeToExt` |
| `compat.ts` | `shiftScreenshotArgs(options, cb)`, `shiftUploadArgs(url, field, options, cb)` reproducing screenshot-basic exactly: if `cb === undefined` then the options slot is the callback and options default to `{ encoding: 'jpg' }` (upload: `{ headers: {}, encoding: 'jpg' }`) |
| `geometry.ts` | `computeOutput(src {w,h}, opts) → { width, height, uv: {x,y,w,h}, taps }`: crop (fractions 0–1 if all ≤ 1, else pixels), then `width/height` (one given ⇒ keep aspect), `maxWidth/maxHeight` (fit inside), `scale` (0.05–1); never upscale beyond the cropped source; even dimensions for video (`evenDims` flag); `taps = clamp(ceil(srcPx/outPx), 1, 8)` per axis |
| `bitrate.ts` | `bitrateForBudget(maxBytes, seconds, {min=500_000, max=16_000_000}) = clamp(floor(maxBytes*8/seconds*0.85))`; `defaultBitrate(width,height,fps)` ≈ `0.1 bits/pixel/frame` clamped |
| `magic.ts` | `sniffMime(bytes: Uint8Array) → 'image/png'|'image/jpeg'|'image/webp'|'video/webm'|'video/mp4'|null`; `mimeMatches(claimed, sniffed)` |
| `frame.ts` | `analyzeSample(rgba: Uint8Array) → { mean, stddev, blank (stddev < 2), placeholder (every pixel ≈ PLACEHOLDER_RGB ±2), hash (FNV-1a hex of quantised pixels) }`; `PLACEHOLDER_RGB = [255, 0, 255]` |
| `tokens.ts` | `class TokenStore<T>` with injected `now()` and `random()`: `create(data, ttlMs) → token` (32 hex chars from 16 random bytes), `get(token)`, `take(token)` (one-time), `sweep() → expired[]` |
| `ratelimit.ts` | `class RateLimiter` sliding window per key, injected clock: `hit(key, limitPerMinute) → boolean` |
| `chunks.ts` | `class ChunkAssembler({ total, size, maxBytes, maxChunkBytes })`: `add(index, bytes) → 'ok'|'done'|error`; rejects index out of range, duplicates, chunk > maxChunkBytes, running total > size or > maxBytes; `result()` concatenates in index order |
| `multipart.ts` | `buildMultipart(parts: ({name, value: string} | {name, filename, contentType, data: Uint8Array})[], boundary?) → { body: Uint8Array, contentType }` |
| `discord.ts` | `buildDiscordPayload(meta) → object` for `payload_json` (content + one embed: player name/id, kind, size, resolution, reason, timestamp; truncate fields to Discord limits; `allowed_mentions: { parse: [] }`) |
| `names.ts` | `autoFileName(date, playerId, kind, ext, id)` → `2026-12-15_21-04-05_p12_shot_ab12cd.png`; `sanitizeSegment` |
| `safepath.ts` | `resolveInside(root, name, allowedExts) → { ok, path } | { ok:false, reason }` using `node:path`: reject absolute paths, `..` escapes, NUL bytes, disallowed extension. (May import node:path; still unit tested.) |
| `errors.ts` | error code union: `'timeout'|'too_large'|'rate_limited'|'busy'|'capture_failed'|'capture_unavailable'|'upload_failed'|'bad_request'|'player_dropped'|'unsupported'|'target_failed'` |
| `protocol.ts` | the TypeScript types of every message in §4 |

## 4. Protocol

### 4.1 Server → client (net event)

`fxshot:req` with one object:

```ts
{ id: string, kind: 'image'|'video', opts: ImageOptions|VideoOptions,
  upload: { mode: 'http'|'latent'|'auto', path: string /* `/${res}/up/${token}` */, token: string,
            chunkBytes: number, latentBps: number, maxBytes: number } }
```

Client answers failures before upload with `fxshot:fail` (`token`, `errorCode`) e.g. `busy`.

### 4.2 Client → NUI (`SendNuiMessage(JSON)`)

```ts
{ type: 'capture', id: string, kind: 'image'|'video', opts, screen: { width, height } /* GetActiveScreenResolution */,
  deliver:
    | { mode: 'callback' }                                   // return data URI to client
    | { mode: 'url', url, field, headers }                   // screenshot-basic requestScreenshotUpload
    | { mode: 'server', endpoint: string /* http://${GetCurrentServerEndpoint()}${path} */, token, chunkBytes, uploadMode } }
{ type: 'stop', id }            // stop a start/stop recording early
```

### 4.3 NUI → client (NUI callbacks; `fetch('https://' + GetParentResourceName() + '/<name>', POST JSON)`)

- `fxshot_ready` `{ caps }` once at load. `caps = { webgl2, bindPath: 'new'|'legacy'|null, imageMimes: string[], videoMimes: string[], cef: navigator.userAgent }`.
- `fxshot_grabbed` `{ id }` as soon as the (first) frame is drawn — client may stop hiding the HUD for images.
- `fxshot_chunk` `{ id, token, index, total, size, mime, data /* base64 */ }` only for latent delivery; client
  forwards with `TriggerLatentServerEvent('fxshot:chunk', latentBps, token, index, total, size, mime, data)`.
- `fxshot_result` `{ id, ok, error?, data? /* data URI, callback mode */, response? /* text, url/server mode */,
  meta: { width, height, mime, bytes, durationMs?, blank, placeholder, hash, truncated? } }`.

### 4.4 NUI → server (HTTP, chunked)

`POST {endpoint}?i={index}&n={total}&size={totalBytes}&mime={encodeURIComponent(mime)}` with the raw chunk as
body (`ArrayBuffer`, **no** Content-Type header and **no** custom headers, so it is a CORS simple request).
Chunks are sent sequentially. Server answers JSON `{ ok: true, done: false }` per chunk and on the last chunk
`{ ok: true, done: true, result }` or `{ ok: false, error }`. Any non-ok aborts.

Server HTTP handler rules (`SetHttpHandler`, `req.path` is relative to the resource, e.g. `/up/<token>`):
1. Only `POST /up/<token>` and `OPTIONS`. Everything else 404 without reading the body.
2. Unknown/expired token ⇒ 403 **before** `setDataHandler` (never read the body).
3. `Content-Length` (if present) > `chunkBytes + 1024` ⇒ 413 without reading.
4. Read body with `req.setDataHandler(cb, 'binary')`; re-check size; feed `ChunkAssembler`.
5. CORS: if `Origin` matches `https://cfx-nui-<res>` or `nui://<res>` echo it in `Access-Control-Allow-Origin`
   (plus `Vary: Origin`); otherwise no CORS header. Answer `OPTIONS` with 204 and allow `POST`.
6. On completion: `sniffMime` must match the claimed family, else `bad_request`.

### 4.5 Latent fallback

`onNet('fxshot:chunk', ...)`: the token must belong to `source` (string compare of player ids); same assembler.

### 4.6 Streamed clips (server-delivered video, 2026-12-16)

Goal: clips up to 10 minutes without holding the clip in the player's NUI memory and without a long upload at the
end. Every **video with `deliver.mode === 'server'`** streams; images and client-side video (`callback`/`url`) keep
the buffered path. Streams always travel over latent events (CEF blocks the HTTP path as mixed content on LAN/public
IPs anyway); `upload.mode` does not apply to them.

- `fxshot:req.upload` gains `stream: boolean` (true for video). The client passes `stream` and `latentBps` on to the
  NUI in `DeliverServer` (`stream?: boolean; latentBps?: number`).
- Pieces: the NUI splits every MediaRecorder chunk (timeslice 1000 ms) into pieces of at most `LATENT_MAX_CHUNK`
  (262144) raw bytes, numbered `seq = 0, 1, 2, ...` in recording order across the whole clip.
- NUI -> client callbacks: `fxshot_spiece { id, token, seq, data /* base64 */ }` for each piece, posted strictly one
  after another (await each post); then after the recorder stops `fxshot_send { id, token, pieces, size, mime, meta }`
  with `meta = { width, height, durationMs, blank, placeholder, hash, truncated? }`; then the usual `fxshot_result`
  (ok, empty response) so the client releases the capture. No Blob of the whole clip is kept.
- Client -> server: `TriggerLatentServerEvent('fxshot:spiece', latentBps, token, seq, data)` per piece and
  `TriggerServerEvent('fxshot:send', token, pieces, size, mime, meta)` once. Only for the current capture whose id and
  token match; types validated as for `fxshot_chunk`.
- Server: latent events are unordered (FXServer sends them round-robin) and `fxshot:send` may arrive before the
  last pieces. `StreamAssembler` (src/shared/stream.ts) keeps pieces by seq in memory: rejects duplicates, seq >=
  100000, pieces > 262144 bytes, empty pieces, and a running total above the request's `maxBytes`. `end(pieces, size)`
  may come at any time; the stream is complete when the end is known and all `pieces` seqs are present; then the
  total must equal `size`. Ownership: only the player the token was issued to (as for `fxshot:chunk`). Any error
  aborts the request with `bad_request` (`too_large` for size).
- On completion the server sniffs the type (must be video/webm), applies the WebM duration patch to the head
  (`patchWebmDuration` moves from src/ui/webm.ts to src/shared/webm.ts; server uses `meta.durationMs`; on patch
  failure keep the bytes as they are) and calls the normal `finish()` (targets, `fxshot:captured`, callback).
- Bitrate cap for streams: `streamBitrateCap(latentBps, duration)` in shared/bitrate.ts =
  `floor(8 * latentBps * (duration + 30) / duration * 0.9)`: the latent queue on the player's PC never holds more than
  about 30 s of upload. Effective bitrate = min(quality bitrate, size-budget bitrate, stream cap) unless `bitrate` is
  given explicitly (then min(bitrate, stream cap)).
- Default size budget: `defaultClip.maxBytes` accepts `"auto"` (new default). With `"auto"` and no `maxBytes` in the
  request, the budget is the smallest `maxBytes` among the request's named targets that define one (discord/http),
  else `maxVideoBytes` (`disk`/`callback`). A number keeps the old fixed default.
- Limits: `maxClipSeconds` may be set up to 600 (default stays 30), `maxVideoBytes` up to 1073741824 (default stays
  52428800). The client's re-normalisation of server requests allows 600 s.
- Timeouts unchanged: server TTL = timeout + duration + 40 s grace; the stream cap keeps the tail upload under ~30 s.

## 5. Server behaviour

- Pending request: `{ id, player, kind, opts, targets, cb, timer, assembler? }` in `TokenStore`, TTL =
  `requestTimeoutSeconds` (+ clip duration for videos). Timeout ⇒ `cb('timeout')`, delete.
- Per player at most 1 pending (`busy`); global `maxPendingGlobal`; `RateLimiter` per player per kind.
- `playerDropped` ⇒ fail that player's pending with `player_dropped`.
- Targets (array allowed; each result recorded): `'callback'` (data URI string for compat, or Buffer-free
  result object for new API), `'disk'` (auto file name under `saveDir`), named targets from config
  (`discord`, `http`). File over a target's `maxBytes` ⇒ that target fails with `too_large`, others continue.
- Discord upload: `POST <webhook>?wait=true`, multipart: `payload_json` + `files[0]`; result URL =
  `attachments[0].url` from the response. HTTP target: multipart with configured `field` and `headers`.
  Timeouts 30 s. Never log webhook URLs.
- Emits local server event `fxshot:captured` with `{ player, kind, mime, bytes, width, height, durationMs,
  blank, placeholder, path?, urls? }`.
- Exports:
  - compat `requestClientScreenshot(player, options, cb(err: string|false, data: string))`: `fileName` ⇒ saved
    via `resolveInside(compatFileNameRoot, fileName, ['png','jpg','jpeg','webp'])`, overwrite allowed, `data`
    = resolved path; no `fileName` ⇒ `data` = data URI. Encoding default `jpg`, quality default 0.92.
  - `requestScreenshot(player, options, cb(err: string|null, result))`, `requestClip(player, options, cb)`.
    `options.target`: `'callback'|'disk'|<named>|array`, default `'disk'`. `options.reason` (shown in Discord).
  - When `compat.aliasScreenshotBasicExports` and the resource name is not `screenshot-basic`, also register
    `on('__cfx_export_screenshot-basic_requestClientScreenshot', setCB => setCB(fn))`. At start, if a resource
    named `screenshot-basic` is started, warn loudly and skip the alias.
- Commands (if enabled; `RegisterCommand(name, handler, true)` = ACE restricted): `/fxshot <id> [target]`,
  `/fxclip <id> [seconds] [target]`. Report result to console, and to the issuing player via
  `chat:addMessage` if issued in-game.

## 6. Client behaviour (src/client)

- `RegisterNuiCallbackType` + `on('__cfx_nui:<name>', (data, cb) => …)` for the four callbacks; always `cb({})`.
- Correlation map `id → { resolve, timer, kind, hudTick? }`, timeout per request (image 15 s, video
  duration + 20 s). Only ids we created are accepted.
- One capture at a time per client: a second request gets `busy` (compat API: callback is still called, with an
  empty string, and a warning is printed, because screenshot-basic callers expect a call).
- HUD hiding (`hud === false`): `setTick` calling `HideHudAndRadarThisFrame()` and `ThefeedHideThisFrame()`;
  wait 3 frames before sending the capture to NUI; for images stop on `fxshot_grabbed` (or 1 s failsafe); for
  videos keep until the result.
- `screen` = `GetActiveScreenResolution()`.
- Exports (`exports('name', fn)`):
  - compat: `requestScreenshot(options?, cb)`, `requestScreenshotUpload(url, field, options?, cb)` via `compat.ts`.
    The alias `__cfx_export_screenshot-basic_<name>` handlers too (same rule as server).
  - new: `screenshot(options, cb(err, result))`, `clip(options, cb)`, `startRecording(options) → id|false`,
    `stopRecording(cb)`, `getCapabilities() → caps|null`. Client-side `deliver` is `callback` or `url` only.
- `onNet('fxshot:req')`: validate shape, build `deliver: server`, run the same pipeline.

## 7. NUI behaviour (src/ui)

- No work at load except feature probing. **No requestAnimationFrame loop while idle.**
- `GameView` (lazy, created on first capture, kept afterwards):
  - Hidden `<canvas>` (not necessarily in DOM), `getContext('webgl2', { alpha: false, antialias: false,
    depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true,
    powerPreference: 'high-performance' })`.
  - Texture init: 1×1 pixel of `PLACEHOLDER_RGB`. Bind new path:
    `gl.texParameterf(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CFX_BIND_GAME_VIEW ?? 0x47d87380)` then reset WRAP_T to
    `CLAMP_TO_EDGE`. Must be `texParameterf` (that is the hooked function).
  - Legacy fallback (only if the probe sample is `placeholder`): new texture, sequence
    `texParameterf(WRAP_T, CLAMP_TO_EDGE)`, `MIRRORED_REPEAT`, `REPEAT` ⇒ flipped texture (flip V in shader).
  - Filtering `LINEAR` (set via `texParameteri` MIN/MAG after binding).
  - Draw: full-screen triangle/quad, fragment shader averages `taps.x × taps.y` bilinear samples across the
    output pixel's footprint inside `uv` rect (from `geometry.computeOutput`); output `vec4(rgb, 1.0)`.
    Orientation: new path texture is top-down per FiveM's helper (`texcoord (0,1)` at bottom-left); verify with
    the helper's coordinates in `EpoxyScript.h` and keep a single `flipY` uniform.
  - Probe sample: draw a 16×16 version into a small FBO and `readPixels` ⇒ `frame.analyzeSample`.
- Image: resize canvas to output size, draw once, notify `fxshot_grabbed`, `canvas.toBlob(mime, quality)`
  (`quality` ignored for png; webp quality 1 ⇒ lossless in Chromium). If `placeholder` ⇒ result error
  `capture_unavailable`.
- Video: separate WebGL canvas at even output size; `const stream = canvas.captureStream(0)`, draw at `fps`
  using a timer aligned to `performance.now()`, call `track.requestFrame()` after each draw; `MediaRecorder` with
  first supported of `video/webm;codecs=vp9`, `video/webm;codecs=vp8`, `video/webm`; `videoBitsPerSecond` from
  opts (`bitrate` or `bitrateForBudget(maxBytes, duration)`); `start(1000)`; stop at `duration` or on `stop`
  message or when collected bytes would exceed `maxBytes` (`truncated: true`). Fix the WebM duration header
  (a small MIT library such as `fix-webm-duration` is acceptable as a bundled dev dependency; check its license)
  so players can seek. Stop all tracks and the rAF/timer afterwards.
- Delivery: `callback` ⇒ `FileReader.readAsDataURL`; `url` ⇒ `FormData` with `field` and file name
  `screenshot.<ext>` (compat) and `headers`, result = response text; `server` ⇒ §4.4, chunk size from message,
  fall back to latent (§4.3 `fxshot_chunk`, base64 chunks of `min(chunkBytes, 262144)`) when `uploadMode` is
  `auto` and the first HTTP chunk throws a network error, or when it is `latent`.
- Errors are always reported via `fxshot_result` with `ok: false` and an error code; never throw silently.

## 8. Tests (vitest)

Every module in `src/shared` gets a test file with edge cases. Server logic that touches FiveM globals is
split so the decision logic (request lifecycle, HTTP handler decision function, target fan-out) can be tested
with fakes: e.g. `createHttpHandler(deps)` returns a function `(req, res)` that tests drive with fake req/res
objects. Target: `npm test` green, `npm run build` produces `dist/`, `npx tsc --noEmit` clean.

## 9. v0.2 (2026-12-16): admin panel, replay buffer, live view, evidence features

Shared types for everything below are already in `src/shared/protocol.ts` and `src/shared/options.ts`
(`CaptureKind 'replay'`, `ReplayOptions`, `ClientSettings`, `ReplaySettings`, `WatermarkSpec`, `LiveParams`,
`LiveFrame`, `ChromaKey`, `thumb`/`offset`/`codec` fields). Extend them if needed, do not rename them.
Facts found in game/source that drive this design:
- FXServer's `https://*.users.cfx.re` proxy no longer resolves (the log shows a `deprecated-` host that has no DNS),
  so there is still no HTTPS path to the server: everything between NUI and server stays on (latent) net events,
  and the panel cannot load media from the server by URL. Only S3/R2 public or presigned URLs are https.
- NUI is Chromium 103+ (WebCodecs `VideoEncoder`/`VideoDecoder` exist since 94; H.264 is not available in CEF
  builds, use VP8/VP9). Check `VideoEncoder.isConfigSupported` at runtime and report it in `Capabilities`
  (`webcodecs: boolean`, `liveCodecs: string[]`).

### 9.1 Config additions (config.json, server only; all optional, defaults shown)

```json
"locale": "en",
"retention": { "days": 30, "maxTotalBytes": "20gb", "keepFlagged": true, "warnTotalBytes": "10gb" },
"signing": { "enabled": true },
"thumbnails": true,
"watermark": { "enabled": false, "text": "{server} | {date} {time} | #{id} {name}", "position": "bottom-right", "opacity": 0.7, "size": 0.022 },
"replay": { "enabled": false, "seconds": 30, "fps": 20, "height": 540, "bitrate": 0, "keyframeSeconds": 1, "maxAfterSeconds": 10, "hud": true },
"live": { "enabled": true, "fps": 15, "height": 480, "bitrate": 900000, "keyframeSeconds": 2, "maxSessions": 4, "maxMinutes": 15, "bytesPerSecond": 262144 },
"panel": { "enabled": true, "command": "fxpanel", "pageSize": 24, "mediaBytesPerSecond": 4194304 },
"report": { "enabled": false, "command": "report", "targets": ["reports"], "replaySeconds": 30, "screenshot": true, "cooldownSeconds": 120, "flag": true }
```

- `{server}` = convar `sv_projectName` or `sv_hostname` with ^-colour codes stripped; `{id}` `{name}` = the
  captured player; `{date}` `{time}` stay in the text and the NUI fills them per frame (player's local time,
  `YYYY-MM-DD`, `HH:MM:SS`). Per request `watermark: false | true | "custom template"` overrides `enabled`.
- `locale`: `en` or `tr`; panel strings and command replies use it.
- New target type `s3` (9.7). Discord targets get optional `"overflow": "<s3 target name>"` (9.7).
- Clamps: replay.seconds 5..120, fps 5..30, height 240..1080, maxAfterSeconds 0..30; live fps 1..30, height
  144..720, bitrate 100k..4M, maxSessions 0..32, maxMinutes 1..120, bytesPerSecond 32k..4M;
  retention.days 0 (= keep forever)..3650; size strings use `parseSize` from src/server/commands.ts (move it to
  shared).
- The server sends `ClientSettings` to every client with `fxshot:cfg` on `playerJoining` (and again to everyone on
  resource start); the client forwards it to the NUI as `{ type:'config', settings }`. Watermark text in
  `ClientSettings` is the template with `{server}` resolved and `{id}`/`{name}` resolved for that player.

### 9.2 Storage, catalog, signing, retention, thumbnails (server)

- **Streams go to disk.** `fxshot:spiece(token, seq, offset, data)`. The server writes each piece at `offset`
  into `<saveDir>/.tmp/<requestId>.part` (fs.open once per request, `fs.write(fd, buf, 0, len, offset)`; serialize
  writes per request). Keep only `{seq -> [offset, length]}` in memory. Reject: seq >= 100000, duplicate seq,
  piece > 262144 bytes, empty, offset < 0, offset + length > request maxBytes, overlapping ranges. Complete when
  the end marker is known and the ranges cover `[0, size)` exactly with `pieces` pieces. Then: read the first 16
  KiB, `patchWebmDuration`; if the patch changes the head, write a new file = patched head + rest (streamed copy),
  else keep the part file. Abort deletes the part file. On startup delete leftover `.tmp/*.part`.
  Images (and the old chunk paths) stay in memory.
- `finish()` works on a `CaptureFile { path?: string; bytes?: Uint8Array; size; mime; sha256 }` instead of
  bytes. The `disk` target renames/moves the file into its final name when it is the first disk target (copy for
  further ones); other targets read/stream from the file. Discord multipart reads the file (still <= its maxBytes).
  The callback/`fxshot:captured` API: `data` (bytes) is only filled for images and files <= 32 MiB; larger results
  give `path` (absolute) instead. Document this in README.
- **Catalog** `<saveDir>/catalog.ndjson`, one JSON per line, append on every finished capture (also when no disk
  target ran: then `file` is absent and only remote URLs are recorded). Entry:
  `{ id, time (ISO), kind, mime, bytes, width, height, durationMs?, file? (relative to saveDir), thumb? (relative),
  player: { id, name, license? }, source: 'command'|'export'|'compat'|'panel'|'replay'|'report', by?: { id?, name?,
  resource? }, reason?, targets: { [name]: { ok, url?, error? } }, sha256, sig?, flagged?: boolean, blank }`.
  Updates (flag, delete) are appended as `{ id, op: 'flag'|'unflag'|'delete', time }`; load folds them. Compact
  (rewrite file) on startup and after retention when more than 30 % of lines are updates. Pure fold/compact logic
  in `src/shared/catalog.ts` (tested); fs in `src/server/catalogstore.ts`. Query API (used by the panel):
  `list({ player?, kind?, source?, flagged?, text?, before?, limit })` newest first, cursor = time+id.
- **Thumbnails**: the NUI makes a JPEG (quality 0.7, max 320x180, fit) of the image or of the first video frame
  and sends it as `meta.thumb` (base64, <= THUMB_MAX_B64; drop it if larger). Server writes `<file>.thumb.jpg`
  next to the file (or under `.thumbs/<id>.jpg` when there is no disk file) and records it. `thumbnails:false`
  disables. Discord embeds for a video use the thumb as the embed image (attach as `thumb.jpg`).
- **Signing**: sha256 of the final file always (stream hash). If `signing.enabled`, `sig = HMAC-SHA256(secret,
  sha256 + '|' + id + '|' + time)` hex; secret = convar `fxshot_sign_secret`, else a random 32-byte hex kept in
  server KVP `fxshot:sign_secret` (`GetResourceKvpString`/`SetResourceKvp`, created once). Discord embed footer
  shows `sha256:<first 16>`. Command `/fxverify <id or file name>` and export `verify(idOrPath) -> { ok, reason }`
  re-hash the file and check the catalog entry and HMAC. README must say what it proves: the file was not changed
  after the server stored it; it does not prove the game screen itself was not manipulated.
- **Retention** every hour and at startup: delete entries (file + thumb) older than `days`, then oldest first
  while the total of files exceeds `maxTotalBytes`; flagged entries are skipped when `keepFlagged`. Append a
  `delete` op per entry. Log a one-line summary.

### 9.3 Replay buffer (NUI + client + server)

- When `ClientSettings.replay` is non-null the NUI starts it once the game view works: a second `GameView` (its
  own WebGL2 context and canvas at the replay size; if a second context fails, share the main one and skip replay
  frames while another capture is running), drawn at `fps` with `nextFrame` timing, `new VideoFrame(canvas,
  { timestamp })` -> `VideoEncoder` (`vp8` first, else `vp09.00.10.08`; `latencyMode: 'realtime'`, bitrate =
  `bitrate || max(300k, w*h*fps*0.12)`), keyframe every `keyframeSeconds` (`encode(frame, { keyFrame })`).
  Close every VideoFrame. Keep a ring of GOPs (`src/shared/replayring.ts`, pure, tested: push chunk {ts, key,
  bytes}; drop whole GOPs once the newest-but-one GOP start is older than `seconds`; `slice(fromTs)` returns the
  chunks from the last keyframe at or before fromTs). Memory guard: drop oldest GOPs above 64 MiB.
- If `hud: false` the replay must not hide the HUD continuously; replay always records what the player sees
  (`hud` is reported in the catalog entry).
- Replay requests: `kind: 'replay'`, `opts: { before, after }` (before <= seconds, after <= maxAfterSeconds).
  The NUI takes `slice(now - before)`, keeps appending chunks for `after` seconds, then muxes a WebM with
  `src/shared/webmmux.ts` (pure, tested: EBML header, Segment with known size, Info (TimecodeScale 1 ms,
  Duration, MuxingApp/WritingApp 'fxshot'), Tracks (one video track, CodecID `V_VP8`/`V_VP9`, PixelWidth/Height),
  Clusters (new cluster at each keyframe or every 5 s, Timecode, SimpleBlocks with relative int16 timecode and
  keyframe flag), Cues (one CuePoint per cluster)). Timestamps start at 0. Test: the muxed output sniffs as
  video/webm, `ffprobe` is not available in tests, so check the EBML structure by parsing it back with the
  existing reader in webm.ts. Deliver through the 4.6 stream path (pieces with offsets, then `fxshot_send` with
  `codec`, thumb from the first keyframe decoded? no: draw the replay canvas into the thumb at request time).
  If the replay is not running: fail with `unsupported` (new ErrorCode `replay_off` if you prefer; add to errors.ts).
- Server: `requestReplay(player, opts, cb)` export and `/fxreplay <id> [seconds] [after] [target...]` (same
  any-order parser idea: first number = before, second = after). Rate limit with clipsPerMinute. TTL = timeout +
  after + 40 s.

### 9.4 Live view

- Admin starts: server checks ACE `fxshot.live`, `live.enabled`, `maxSessions`; creates `sid` (16 hex), sends
  `fxshot:live` `{action:'start', sid, params}` to the player; session ends on admin stop, admin or player drop,
  `maxMinutes`, or resource stop (`{action:'stop'}` to the player). Several admins may watch the same player:
  one session per player, a set of watchers; a new watcher asks the player for a keyframe (`action:'key'`).
- Player NUI: own canvas at `height` (16:9 of the source), `VideoEncoder` like 9.3 with the live params,
  keyframe every `keyframeSeconds` and on `key`. Each encoded chunk -> NUI callback `fxshot_live` (LiveFrame) ->
  client -> server: `emitNet('fxshot:lframe', frame)` when `data.length <= 12000`, else
  `TriggerLatentServerEvent('fxshot:lframe', live.bytesPerSecond, frame)`. If the player is still sending the
  previous frame (callback not resolved) drop non-key frames rather than queueing (keep latency low); count drops.
- Server relays to every watcher (`emitNet` / `TriggerLatentClientEvent` by the same size rule), only for an
  active sid whose player is the sender; frames over 512 KiB are dropped.
- Admin NUI: `src/ui/live/player.ts`: reorder buffer by seq (`src/shared/reorder.ts`, pure, tested; window 300
  ms or 8 frames; on a gap that does not fill in time, skip to the next keyframe), `VideoDecoder` configured from
  the first keyframe's codec/size, draw decoded frames to the panel canvas. Show fps, kbps, latency
  (arrival time vs ts drift), drops.
- The player is not told (same as spectating). `live.notifyPlayer` (default false) shows a small "admin is
  watching" text in the player's NUI if true.

### 9.5 Chroma key, trim, watermark (NUI)

- `chromaKey`: request option `chromaKey: '#00ff00'` or `{ color, tolerance?=0.25, softness?=0.1 }`. Done in
  the draw shader: alpha = smoothstep(tolerance, tolerance + softness, distance(rgb, key)); also remove the key
  colour spill (clamp the key's dominant channel to the max of the other two where alpha < 1). Output must keep
  alpha: forces encoding png (or webp when asked); jpg + chromaKey -> png. `trim: true` crops to the bounding
  box of alpha > 0.02 on the CPU after readback (pure helper `alphaBounds(rgba, w, h)` in shared, tested).
- `watermark`: drawn into every output frame (image, clip, replay, NOT live) as text with a dark outline,
  `size` x output height px, margin 1.5 % of height, at `position` with `opacity`; `{date}`/`{time}` replaced
  with the current local time each second. Implement by rendering the text to a small 2D canvas and drawing it as
  a textured quad in the existing WebGL pass (re-upload only when the text changes).
- Server resolves the watermark per request (9.1) and puts it in `opts.watermark`.

### 9.6 Admin panel (in-game NUI)

- Same `ui_page` (the capture page). The panel is a full-screen overlay in the same document, hidden by default;
  shown with `{type:'panel', ev:'open'}`, which the client sends after `/fxpanel` (`panel.command`, ACE
  `fxshot.panel`) and `SetNuiFocus(true, true)`; ESC / close button -> `fxshot_panel {op:'close'}` -> client
  `SetNuiFocus(false,false)`. The NUI is never in the game-view capture, so the panel never shows in captures.
- Permissions (server checks every op; client hides what is not allowed): `fxshot.panel` view gallery,
  `fxshot.capture` request screenshot/clip/replay, `fxshot.live` watch, `fxshot.manage` flag/delete/verify.
  `group.admin` gets all in README examples.
- Ops (NUI -> `fxshot_panel {op, rid, ...}` -> client -> `emitNet('fxshot:panel', op, rid, args)`; server answers
  `emitNet('fxshot:panel:res', rid, result)` (small JSON) or latent for list pages with thumbs):
  `players` (online: id, name, ping, replay available), `list` (catalog query, thumbs inlined as data URIs, page
  size `pageSize`), `capture` ({player, kind, options, targets?}; result arrives via a `fxshot:panel:ev`
  `captured` event with the new entry), `media` ({id}), `mediaCancel`, `flag`/`unflag`, `delete` (removes file),
  `verify`, `liveStart`/`liveStop` ({player}), `sendTo` ({id, target}: send an existing entry to a named target).
- Media: if the entry has an https URL from an s3 target, the panel uses it directly (`<img>`/`<video>`).
  Otherwise the server streams the file: `fxshot:panel:media(rid, seq, offset, total, mime, base64)` latent, 256
  KiB pieces, `panel.mediaBytesPerSecond`, at most one transfer per admin (a new one cancels the old). Images:
  collect -> Blob URL. Videos: MediaSource (`video/webm; codecs="vp9"` or vp8 from the entry's codec, fall back
  to collecting into a Blob if MSE says unsupported), append in order with a small reorder buffer, playback starts
  when the first ~1 MiB is in. Show progress.
- Layout (dark, compact, keyboard friendly; no framework, plain TS + CSS in the bundle): left sidebar with tabs
  Players / Gallery / Live; Players: searchable list, row actions Screenshot, Clip (seconds + quality), Replay
  (seconds), Watch; Gallery: filter bar (player, kind, source, flagged, text), thumbnail grid with kind/duration
  badges and time, infinite scroll; Viewer: media, metadata (player, time, size, resolution, duration, source, by,
  reason, targets with links, sha256 + signature status), actions Flag, Delete (confirm), Verify, Send to target,
  Copy link (when https URL). Live: canvas, stats, stop; can watch from Players or Viewer.
- i18n: `src/ui/i18n.ts` with `en` and `tr` tables (all strings), chosen by `locale`.
- Captures triggered from the panel get `source:'panel'`, `by:{id,name}` and an optional reason typed in the
  panel; default targets `["disk"]` (config `panel.targets` optional).

### 9.7 S3 / R2 target and Discord overflow

- `{ "type": "s3", "endpoint": "https://<account>.r2.cloudflarestorage.com", "region": "auto", "bucket": "...",
  "accessKeyId": "convar:fxshot_s3_key", "secretAccessKey": "convar:fxshot_s3_secret", "prefix": "fxshot/",
  "publicBaseUrl": "", "presignSeconds": 604800, "maxBytes": 1073741824 }`. Single `PUT` (path-style URL
  `endpoint/bucket/prefix+name`), AWS SigV4 written with node:crypto (`src/shared/sigv4.ts` pure + tested with
  the AWS documented example vectors; no SDK), body streamed from the file, `x-amz-content-sha256` = the file's
  sha256, `Content-Type` = mime. Result URL: `publicBaseUrl + key` if set, else a presigned GET URL
  (`X-Amz-Expires` = presignSeconds, max 604800).
- Discord `overflow`: when a file is larger than the Discord target's `maxBytes`, upload it to the named s3 target
  (reuse the result if that target already ran for this capture) and post the embed with the link (and the thumb
  as image) instead of skipping. Without overflow keep today's behaviour (skip with a warning).

### 9.8 Report command

- `report.enabled`: `/report <text>` for every player: rate limited by `cooldownSeconds`; takes a screenshot (if
  `screenshot`) and a replay of `replaySeconds` (if the player's replay buffer runs, else a screenshot only),
  sends both to `report.targets` with reason = text, catalog `source:'report'`, flagged when `report.flag`. Replies to the
  player in chat (localized). Export `report(player, text)` for other resources.

### 9.10 Live view v2 (2026-12-16)

Improvements to 9.4 / the Live tab. Keep everything that works today (relay transport, reorder buffer, decoder);
add on top. Idea for WebRTC taken from how utk_streamer (GPL) streams: no code from it may be copied.

**Config** (`live`, new keys, defaults):
`"transport": "relay"` (`relay` | `webrtc` | `auto`), `"iceServers": [{ "urls": "stun:stun.cloudflare.com:3478" }]`
(each `{urls: string|string[], username?, credential?}`; `credential` may be `convar:NAME`; at most 8; urls must
start with `stun:`, `stuns:`, `turn:` or `turns:`), `"rtcTimeoutSeconds": 6` (2..30), `"maxHeight": 720` (144..1080),
`"maxFps": 30` (1..60), `"minBitrate": 150000` (50k..bitrate), `"maxWatchPerAdmin": 4` (1..9).
README must say plainly: WebRTC sends video peer-to-peer, so the player and the admin see each other's public IP
address; `relay` never does; TURN (`turn:` server with credentials) hides the IPs from each other only if you force
relay candidates (`"iceTransportPolicy": "relay"`, optional key, default "all").

**1. WebRTC transport.** Per watcher, not per session: a session (one player) can feed relay watchers and RTC
watchers at the same time.
- `liveStart {player, transport?}` -> server picks `transport` (request may only narrow: `relay` always allowed;
  `webrtc`/`auto` only if config allows: config `relay` -> always relay; config `webrtc` -> request may ask relay or
  webrtc; config `auto` -> any). Answer `{ sid, transport, iceServers?, iceTransportPolicy? }` (iceServers with
  credentials resolved, only when transport != relay).
- Signaling relay through the server: event `fxshot:rtc` with `(sid, watcher|player, msg)` where msg is
  `{ t: 'offer'|'answer'|'ice'|'bye'|'fallback', sdp?, candidate? }`; JSON size <= 16 KiB, at most 200 messages
  per watcher per session (then the watcher falls back to relay). Server forwards player <-> that watcher only, for
  an active sid and an active watcher. The client forwards between NUI (`fxshot_rtc` callback / `{type:'rtc'}` or
  panel message) and the server.
- Player side (NUI, src/ui/rtc.ts): one `RTCPeerConnection` per RTC watcher (map watcher -> pc), media = the live
  canvas `captureStream(fps)` video track (the same canvas the WebCodecs path draws into; drawing continues while
  there are any watchers). The player is the offerer: on `{action:'rtcWatch', sid, watcher, iceServers, policy}`
  create pc, addTrack, createOffer, send; apply answer/ice. Set `sender.setParameters` encodings[0].maxBitrate to
  the session bitrate. Close the pc on bye/stop.
- Admin side (panel, src/ui/panel/rtcwatch.ts): pc receiving the track into a `<video muted autoplay playsinline>`;
  if not `connected` within rtcTimeoutSeconds (auto) -> send `fallback`, close pc, and continue as a relay watcher
  (server adds it to the relay set and asks the player for a keyframe). Transport `webrtc` (forced) shows an error
  instead of falling back. Stats via `getStats()` once a second: fps (framesPerSecond / framesDecoded delta), kbps
  (bytesReceived delta), rtt (candidate-pair currentRoundTripTime), packetsLost -> same stats bar.
- The WebCodecs encoder on the player runs only while there is at least one relay watcher (start/stop it as the
  relay set changes; keyframe when a relay watcher joins).

**2. Quality selector.** Panel: height (240/360/480/720, capped by maxHeight) and fps (10/15/30, capped by maxFps)
selects per watched player. Op `liveParams {player, height?, fps?}` (fxshot.live). Server keeps the session params
(the last request wins, all watchers share them), sends `{action:'params', sid, params}`; the player resizes its live
canvas and recreates/reconfigures the encoder (forced keyframe). RTC tracks follow the canvas size automatically.

**3. Adaptive bitrate (relay).** Pure controller `src/shared/abr.ts` (tested), run in each relay watcher:
inputs per second = {received kbps, frames received, gap skips, latency samples (arrival - ts, minus the minimum
seen = queueing delay)}. Rules: queueing delay p50 over the last 2 s > 700 ms or any gap skip -> target = max(min,
0.7 x current); delay < 250 ms for 8 s and no skips -> target = min(max, 1.15 x current); otherwise hold; at most
one change per 2 s. Watcher sends op `liveRate {player, bitrate}` when the target changes; server takes the minimum
over that session's relay watchers (fresh within 10 s, else drop that vote), clamps to [minBitrate, live.bitrate],
and forwards `{action:'bitrate', sid, bitrate}` to the player, which reconfigures the encoder (keyframe). RTC needs
no ABR (the browser does it).

**4. Record from live.** Button in the live view: op `liveRecord {player, quality?}` -> server starts a normal clip
of that player (requestClip, duration = maxClipSeconds, source 'panel', by admin, reason 'live recording', targets
panel default) at normal clip quality (independent of the live stream); answer `{ started:true }`; button turns to
Stop: op `captureStop {player}` -> server sends `fxshot:stop` `{ id }` for that player's current server request ->
client ends the capture early like a normal stop (existing `{type:'stop'}` NUI path), the clip is delivered and
shows up via the `captured` event. Also a "Screenshot" button = the existing capture op with kind image.
The player's clip capture uses the main GameView; live uses its own view, so both run together.

**5. Layout.** Live tab: grid of up to `maxWatchPerAdmin` tiles (1 = full, 2 = side by side, 3-4 = 2x2, more = 3x3).
Each tile: the video (canvas for relay, video element for RTC), name and transport badge, stats line, buttons
(quality menu, record/stop with elapsed time, screenshot, focus, close). "Focus" makes one tile big and the others a
strip; "Wide" hides the sidebar for the live tab. Double-click a tile = focus. Starting Watch from Players adds a
tile (or focuses it if already open).

**6. Cleanup and limits.** All existing rules (maxSessions, maxMinutes, drops, resource stop) cover RTC watchers
too; on end send `bye` to both sides. maxWatchPerAdmin enforced on the server.

## Deviations

(implementers: record any deviation from this contract here, with the reason)
- M0: `config.ts` treats a user-supplied `targets` object as a full replacement of the example targets (no deep merge), otherwise the two example targets in §2 would reappear next to the user's own. Warnings for unset `convar:` targets name the target only, never the value.
- M0: `Limits` (options.ts) carries `defaultDuration/defaultFps/defaultHeight/defaultMaxBytes` beyond the max* fields; `limitsFromConfig(config)` builds it. A clip without `maxBytes` gets `defaultMaxBytes`.
- M0: `computeOutput` also returns `srcRect` (crop in whole pixels); `uv` is in fractions of the full source texture. `autoFileName` uses UTC and accepts `shot|clip|image|video`.
- M0: `ChunkAssembler` throws `RangeError` on invalid params (`ChunkAssembler.validate()` available); `add()` may also return `empty_chunk` and `size_mismatch`.
- M0: client/UI tsconfig include the DOM lib (shared code uses TextEncoder); separate tsconfig per side (`src/{client,server,ui}/tsconfig.json`); `safepath.ts` is excluded from client/ui.
- M0: `scripts/zip.mjs` is our own small zip writer (deflate); CRC32 tested against zlib.crc32.
- server: HTTP chunk requests may carry optional advisory query params `w`, `h` (px), `d` (durationMs), `blank`/`ph` (`1`/`0`), `hash` (hex) — usable on any chunk (later values win). The latent event accepts an optional 7th argument `{ width, height, durationMs, blank, placeholder, hash }`. Without them `fxshot:captured` simply omits width/height.
- server: chunks must arrive strictly in order (index == next expected); duplicates, skips, changed `n`/`size`/`mime` between chunks, or `n < ceil(size / chunkBytes)` abort the request (`bad_request`). Any error after the token is validated aborts the pending request, so the server callback fails immediately instead of waiting for the timeout.
- server: error responses are `{ ok:false, error }` with status 400 (`bad_request`), 403 (`forbidden`, unknown/expired/spent token), 404 (`not_found`), 413 (`too_large`), 500 (`upload_failed`). The final-chunk success response is `{ ok:true, done:true, result:{ id, bytes, mime } }` and is sent right after verification; target delivery (Discord etc.) continues in the background and is NOT reflected in it.
- server: `OPTIONS /up/<anything>` always answers 204 (does not reveal token validity). A token that is not 32 hex chars is 404.
- server: new-API result object: `{ id, player, kind, mime, bytes, width?, height?, durationMs?, blank, placeholder, hash?, path?, url?, urls[], data? (only with the `callback` target, images only), targets: { <name>: { ok, error?, path?, url? } } }`. `cb(err, result)`: `err` is null when at least one target succeeded, else the first target's error code (result is still passed). `callback` target on a video yields `unsupported` for that target. `options.discord = { webhook = '<target name>', content }` adds the named target and overrides the message text; `options.timeout` (seconds, 5..300) overrides `requestTimeoutSeconds`.
- server: the pending request is released (player can capture again) as soon as the upload is complete and verified, not after target delivery.
- server: `fxshot:captured` also carries `hash`. `player` is a number.
- server: compat export errors are passed as the error-code string, e.g. `cb('timeout')`, `cb('bad_request')` (rejected `fileName`), `cb('player_dropped')`.
- client/ui: one `GameView` (single WebGL canvas) serves images and video instead of a separate video canvas; one capture runs at a time so there is no conflict.
- client/ui: `fxshot_ready` is sent at load with `bindPath: null` (binding at load would make the core copy every frame forever) and sent again after the first successful capture with the real `bindPath`.
- client/ui: WebM duration is fixed by our own EBML patch (`src/ui/webm.ts`, unit tested) instead of `fix-webm-duration`; it also voids a stale SeekHead. Only the first 16 KB are rewritten.
- client/ui: `LatentMeta` (`width,height,durationMs,blank,placeholder,hash`) added to `NuiChunkBody` and `LatentChunkArgs`; sent as query params `w,h,d,blank,ph,hash` on HTTP chunks and as the 7th `fxshot:chunk` arg (per server protocol).
- client/ui: client compat alias is registered unless our name is `screenshot-basic` or it is `started` (the client cannot read `config.json`, so `aliasScreenshotBasicExports` is not consulted there).
- client/ui: `fxshot:req` payloads are re-validated; `path` must match `/<res>/up/<32 hex>`, chunk/latent settings are clamped, video opts re-normalised with permissive limits (120 s, 60 fps, 2160 p). Non-busy failures of compat exports also call back with `''` plus a warning. `startRecording(options, cb?)` accepts an optional result callback besides `stopRecording(cb)`.
- client/ui: the 12-try placeholder wait (about 0.7 s) after binding is the only latency of a first capture; later captures only run a 16x16 sample.
- review: video recording drops every chunk after a `maxBytes` truncation (keeping a later chunk would corrupt the WebM stream).
- review: default clip bitrate is `min(defaultBitrate, bitrateForBudget(maxBytes))` instead of the full budget.
- review: a latent upload may restart at index 0 once after HTTP chunks (first HTTP chunk may have arrived even though the NUI saw a network error, e.g. unreadable CORS reply); HTTP chunks after latent ones are refused.
- review: video timeouts include upload time: server TTL = timeout + duration + 40 s; client = duration + 60 s.
- review: exports are registered through `globalThis.exports`: in the CommonJS server bundle the bare `exports` is the module object (found by a smoke load of dist/server.js); saveDir/compatFileNameRoot resolve against the server working folder, not the resource folder.
- in-game test (2026-12-16): CEF blocks `fetch('http://<LAN/public ip>:30120/...')` from `https://cfx-nui-fxshot` as mixed content, so HTTP upload only works on loopback. `auto` now resolves to `latent` in the NUI when `isMixedContentBlocked(location.href, endpoint)`; `http` mode is left as is (it fails).
- in-game test (2026-12-16): `GetResourceState('screenshot-basic')` follows `provide` (ResourceManagerImpl::GetResource withProvides), returning fxshot's own state when no real screenshot-basic exists. Both sides now check the exact name via GetNumResources/GetResourceByFindIndex first (`exactResourceState`).
- in-game test (2026-12-16): FXServer's Node runtime sandboxes fs (NodeScriptRuntime::NodePermissionCallback + FilesystemPermissions.cpp): writes are only allowed inside the resource's own folder or another resource granted by `add_filesystem_permission <src> write <target>`; paths outside resource folders fail with ERR_ACCESS_DENIED. saveDir/compatFileNameRoot now default to `captures` and resolve against fxshot's folder (`src/server/paths.ts`); `@res/dir` maps to another resource. This supersedes the earlier cwd-relative review note.
- in-game test (2026-12-16): latent events are not delivered in order (EventReassemblyComponent sends pending events round-robin, so a smaller last chunk finishes first). The server now accepts latent chunks in any order (duplicates and out-of-range indexes still fail); HTTP chunks stay strictly ordered. The HTTP->latent reset no longer requires index 0.
- in-game test (2026-12-16): default clip bitrate raised from 0.1 to 0.3 bits/pixel/frame (720p30: 2.8 -> 8.3 Mbit/s, about 10 MB per 10 s, still under the 18 MiB default budget). CEF's realtime software VP9 smeared motion at the old rate. Auto file names use the server's local time instead of UTC.
- in-game test (2026-12-16): `defaultImage` config (default PNG) for the new API and commands; compat exports keep jpg 0.92. The NUI reads the real game-view texture size with `textureSize()` in a 1-pixel shader and uses it as the source size (fallback: client screen size), so a full-size capture samples texel centers 1:1 (an exact copy) even when GetActiveScreenResolution differs from the backbuffer.
- in-game test (2026-12-16): default clip height raised to 1080 (config + client fallbacks). A 1080p30 10 s clip came out at 10.4 Mbit/s, 300 frames, no gap over 36 ms on an RTX 4060 laptop.
- 2026-12-16: shared `quality` option for image and video exports: presets low/medium/high/max or 0..1 (`parseImageQuality`, `parseVideoQuality`, `videoQualityFactor` in options.ts). Video quality scales the default bitrate (0.75 = 1x, 1 = 1.6x, cap 20 Mbit/s); maxBytes still caps it. New-API images with a quality but no encoding use jpg (png for max) via `applyImageDefaults`. Config: `defaultClip.quality` (default high), `defaultImage.quality` accept presets.
- 2026-12-16 streamed clips (§4.6): implemented as specified, with these readings. `upload.maxBytes` for video stays `maxVideoBytes` and is the hard limit of the server's `StreamAssembler`; the size budget `opts.maxBytes` (auto or explicit) only drives the NUI's truncation and bitrate. A stream piece larger than 262144 bytes aborts with `bad_request` (too_large only for running-total or declared-size overrun). Legacy `fxshot:chunk`/HTTP chunks are still accepted for a video request (not refused). The `http` target default `maxBytes` clamp rose to 1 GiB with `maxVideoBytes`. An unparsable `defaultClip.maxBytes` string falls back to 18 MiB with a warning (not to "auto"). `patchWebmDuration` moved to `src/shared/webm.ts` (test: `tests/webm.test.ts`). Untested glue: the streaming branch of `captureVideo` (MediaRecorder, `fxshot_spiece`/`fxshot_send` posts) and the FiveM natives in `src/client/main.ts` / `src/server/main.ts`.
- in-game test (2026-12-16): streamed clips (4.6) work. 1080p30 60 s = 112.8 MB (15.8 Mbit/s, 1800 frames) and 300 s = 435.5 MB (12.2 Mbit/s, 9000 frames), both with no frame gap over 45 ms and no decode errors; server on the same PC, latentBytesPerSecond 2 MiB/s.
- v0.2 NUI/client: `fxshot:spiece` args are `(token, seq, offset, data)`; `fxshot:live` start params may carry `bytesPerSecond` (additive field of `LiveParams`; the client uses it for latent `fxshot:lframe`, default 262144) and the client only forwards `fxshot_live` frames whose `sid` is the session it was told to start.
- v0.2 NUI: thumbnails (JPEG q0.7, 320x180) are made only for `deliver.mode === 'server'`. Latent image chunks carry `meta.thumb` on every chunk (7th arg); HTTP chunks carry it as query `th=` on the LAST chunk only and only when the url-encoded value is <= 6000 chars (Node's 16 KiB request line limit), so on HTTP larger thumbnails are dropped. Streams send it once in `fxshot_send.meta`, together with `codec` (`vp8`|`vp9`).
- v0.2 NUI: the watermark of a replay is the global `ClientSettings.watermark` baked into the frames as they are recorded; a per-request `opts.watermark` on a replay request is ignored (frames are already encoded). Live frames never carry a watermark.
- v0.2 NUI: `src/shared/watermark.ts` is the server's (settings/template resolution); the NUI's `{date}`/`{time}` fill and box layout live in `src/shared/wmtext.ts`.
- v0.2 NUI: the replay buffer and every live session each create their own `GameView` (own WebGL context, own bind of the game-view texture), so up to three contexts exist (capture, replay, live). If no second context can be made the replay shares the capture view and skips frames while an image/video capture runs (a replay request itself does not count as a capture). The buffer restarts (ring cleared) when the game view's aspect ratio changes, because a clip must not mix sizes. The replay clip starts at the keyframe at or before `now - before`, so it can be up to `keyframeSeconds` longer than requested. Replay frame timestamps are `performance.now()` ms.
- v0.2 NUI: chroma keying averages alpha per tap and writes un-premultiplied colour; the context is now `alpha: true` (output alpha is 1.0 without a key). `trim` runs a keyed pass, reads the pixels back, then redraws only the opaque bounding box (so the watermark is placed on the trimmed image). Watermark text is blended with straight alpha over the frame, which is exact on opaque pixels and slightly dark on semi-transparent keyed ones.
- v0.2 live (player): when `fxshot_live` is still unresolved, delta frames are dropped, a keyframe is forced, and further delta frames are dropped until it arrives; sequence numbers are assigned only to frames that are sent, so a gap in `seq` always means a lost latent event, never a deliberate drop. `LiveFrame.codec` is the full WebCodecs string (`vp8` or `vp09.00.10.08`), `ts` is microseconds since the session start. Capabilities gained `webcodecs` and `liveCodecs` (`['vp8','vp9']` subset); the NUI's user agent is logged once by the client.
- v0.2 client: `replay` request timeout is `before + after + 55 s`; kind `replay` is re-normalised with `normalizeReplayOptions(opts, 120, 30)` and never hides the HUD. Untested glue (cannot run outside the game): `src/ui/gameview.ts` (shaders, watermark texture, readback), `encoder.ts` (WebCodecs), `replay.ts`, `live.ts`, `frameloop.ts`, `thumb.ts`, the replay/thumb/offset branches of `capture.ts`, `src/ui/main.ts` wiring and the FiveM natives in `src/client/main.ts`.
- v0.2 server (2026-12-16): `parseSize` lives in `src/shared/size.ts` (also accepts g/gb/gib/t/tb; `commands.ts` re-exports it); config `maxTotalBytes` also takes a plain number or digit string, 0 = unlimited.
- v0.2 server: stream pieces are tracked by `src/shared/ranges.ts` (`RangeTracker`: seq -> [offset, length], overlap/gap/maxBytes checks) and written by `PartFile` (`src/server/capturefile.ts`); `StreamAssembler` (stream.ts) is no longer used by the server but stays (tested). For stream requests the claimed mime must be `video/*` (checked synchronously); the sniff of the bytes on disk happens when the file is complete and then fails with `bad_request` via the callback.
- v0.2 server: `Capture` (targets.ts) has `bytes?`/`path?`/`temp?`/`size`/`sha256`/`thumb?` instead of `bytes`. The `disk` target runs first (it moves the temp file); then the other targets run in parallel against the moved file. A temp file no disk target moved is deleted after delivery and cataloguing. `FsLike` gained readFile/rename/copyFile/unlink/access and `TargetDeps` gained `put` (streamed PUT, `nodePutSender`).
- v0.2 server: `RequestManagerDeps` gained `tmpDir` (`<saveDir>/.tmp`), `serverName`, `playerLicense`, `record` (thumb + signature + catalog, `createRecorder`); `RequestParams` gained `source`/`by`/`flagged`. Callers of the exports cannot set them (only `runCommand` and the reporter can); `by.resource` comes from `GetInvokingResource()`.
- v0.2 server: replay requests from `/fxreplay` and the exports get catalog source `replay` (the issuing admin is in `by`); from `/report` they are `report`. `ReplayOptions` gained `maxBytes` (additive; auto budget like clips). `hud` in the catalog = `opts.hud` for images/clips, `replay.hud` for replays.
- v0.2 server: results above 32 MiB for the new-API `callback` target give `path` (a `disk` target is added implicitly and `targets.callback = { ok, path }`); compat is unchanged. `fxshot:captured` also carries `id`, `sha256`, `source`.
- v0.2 server: `verify` returns `{ ok, reason, id?, sha256? }` with reason `ok | not_found | no_file | file_missing | hash_mismatch | unsigned | bad_signature | no_secret`; the export returns a promise and also calls an optional callback (Lua cannot await).
- v0.2 server: the replay buffer cannot be seen from the server, so the report command asks the client and treats `replay_off`/failure as "screenshot only"; when `replay.enabled` is false no replay is requested at all. Sequence is screenshot first, then replay (one pending request per player).
- v0.2 server: besides `fxshot:cfg` on `playerJoining` (sent at once and again after 10 s, because the joining client script may not listen yet) and on start, the server answers `fxshot:cfgRequest` (client may send it after it started). Not in the contract; harmless if unused.
- v0.2 server: new config keys beyond 9.1: `live.notifyPlayer`, `panel.targets` (default `["disk"]`), `commands.replay` (`fxreplay`), `commands.verify` (`fxverify`); `report.targets` is checked against the configured targets only when `report.enabled`.
- v0.2 server: `src/client/tsconfig.json` and `src/ui/tsconfig.json` exclude `shared/signing.ts` and `shared/sigv4.ts` (node:crypto) like `safepath.ts`.
- v0.2 server: HTTP/latent meta may carry `thumb` (base64 JPEG, <= `THUMB_MAX_B64`) and `codec`; the thumbnail is only kept if it decodes to a JPEG. Thumbnails are not stored for compat requests.
- v0.2 panel: NUI -> client callback body is `{op, rid, args}`; client -> NUI messages are `{type:'panel', ev:'open'|'close'|'res'|'event'|'media'|'lframe', data}` (`res`: {rid, result}; `event`: {name, data}).
- v0.2 panel: `fxshot:panel:open` payload also carries `features {replay, live}` and `limits`; shared types and arg validation are in `src/shared/panelops.ts`.
- v0.2 panel: `verify` needs `fxshot.panel` (not manage); extra error codes `not_found`, `no_file`, `live_off` (panel only, not in ERROR_CODES).
- v0.2 panel: `capture` answers `{started:true}` at once; the result comes as `fxshot:panel:ev` `captured` {rid, entry} or `failed` {rid, player, kind, error}. `media` answers {total, mime, kind, codec} or {url}; pieces may arrive before the answer. Extra events: `mediaError`, `liveEnded`.
- v0.2 panel: `sendTo` does not persist the new target in the catalog (no catalog op for it); the NUI shows the link for the session only. Entries sent to the NUI carry no file paths, license or signature (only `hasFile`, `signed`).
- v0.2 panel: media pieces are ordered by `ReorderBuffer(Infinity, Infinity)` with only seq 0 marked key, so it never skips a gap. Raw pieces are kept for the Blob fallback only up to 128 MiB. `MediaStreamer` reads with a file handle and paces with an injected clock (tests use a virtual clock, not fake timers).
- v0.2 panel: panel CSS is a TS string (`src/ui/panel/style.ts`), no build change. The panel DOM is rebuilt at every open; live view and media transfer stop when it closes. `CatalogStore.thumbPath` added.
- v0.2 panel: untested glue: `src/ui/panel/{app,players,gallery,viewer,livetab,media,livewatch,dom}.ts` (DOM, MediaSource, WebCodecs), the natives in `src/client/main.ts` and `src/server/main.ts` wiring.
- v2 live (2026-12-16): signaling event is `fxshot:rtc`. Client -> server: `(sid, peer, msg, role)` (`role` = the role the sender plays; the server uses it only when the pairing allows both, i.e. an admin watching themselves) where `peer` is the other side's server id (player -> watcher id, watcher -> player id). Server -> client: `(sid, peer, msg, role)`; `role` (`'player'` | `'watcher'`) is the role the receiving client plays, so one client that both plays and watches can tell the two apart. The player's NUI gets it as `{type:'rtc', sid, peer, msg}`, the panel as a panel event `rtc`. NUI -> client callback is `fxshot_rtc` `{sid, peer, msg, role}` (player sender and panel alike); the client only checks the shape, the server checks pairing and budget.
- v2 live: new server -> player `fxshot:live` actions `params` (`params:{height?,fps?}`), `bitrate`, `encoder` (`on`), `rtcWatch` (`watcher`, `iceServers`, `policy`); `start` also carries `relay:false` while only WebRTC watchers exist (the encoder stays off). `fxshot:stop` is `{ id }` with the request id the client got in `fxshot:req`.
- v2 live: ICE credentials: the whole config tree is already convar-resolved in `mergeConfig`, so `credential: "convar:NAME"` is read with GetConvar at config load, not per `liveStart`. An empty (unset) credential drops a `turn:` entry with a warning that names the index only. The resolved list is sent to the player and the admin (inherent to WebRTC); the player-side client can see a TURN credential, README says so.
- v2 live: `iceTransportPolicy` (`all`|`relay`) added as a `live` key as 9.10 suggests; a `relay` policy without any `turn:` server warns at load. `live.height` / `live.fps` now clamp to `maxHeight` / `maxFps` (was fixed 720 / 30); the client's `fxshot:live` clamps are 144..1080 and 1..60.
- v2 live: `liveStart` answer is `{ sid, player, name, params:{fps,height,bitrate,minBitrate}, transport, iceServers?, iceTransportPolicy? }`. `bitrate` is the ceiling the ABR works under. Errors: new panel error `watch_limit` (maxWatchPerAdmin) next to `live_off`, `busy`, `player_dropped`. A repeated `liveStart` for a player the admin already watches returns the same session (no extra slot) and, for a relay watcher, asks the player for a keyframe: the relay watcher's stuck-stream "need key" reuses it.
- v2 live: `negotiateTransport` answers `auto` as `auto` (the panel then tries WebRTC and may fall back); a forced `webrtc` watcher cannot send `fallback` (the server ignores it). A signaling budget overrun (200 messages per watcher per session, both directions) moves even a forced `webrtc` watcher to the relay and tells it with a `fallback` message.
- v2 live: ACE: `liveParams`/`liveRate` need `fxshot.live`; `liveRecord`/`captureStop` need `fxshot.capture` (they create or end a capture) and `liveRecord` also requires that the admin currently watches that player. `captureStop` only stops a pending `video` request of that player (any admin with the permission may stop it; the clip is still delivered). `liveRecord` omits `quality` unless given so the normal `defaultClip.quality` applies.
- v2 live: ABR reading of the rules (`src/shared/abr.ts`): the delay p50 is taken over the samples of the last 2 s (so one slow second between good ones is only the midpoint); "good for 8 s" restarts after every raise (slow probing, never faster than +15 % per 8 s) and after any second that is not good; seconds without frames are not good. Watchers repeat their target every 5 s while it is below the ceiling so it stays fresh (the server drops votes older than 10 s); with no fresh vote the session runs at the ceiling. `kbps` is not an ABR input (frames received, skips and per-frame drifts are).
- v2 live: player side: the live canvas is captured with `captureStream()` without a frame-rate argument (a frame is captured on every draw, so changing fps needs no new stream); a size or fps change recreates the WebCodecs encoder (a late chunk of the old encoder is dropped, so no chunk carries the wrong size), a bitrate change calls `configure()` on the running encoder and forces a keyframe. The RTC sender bitrate is `live.bitrate` (the ceiling) as `maxBitrate`; the browser adapts below it.
- v2 live: signaling that reaches the admin NUI before its `liveStart` answer (the player's offer can win the race) is kept for up to 24 messages / 8 sessions and replayed into the new tile.
- v2 live: the grid is plain CSS grid driven by `chooseLayout` (`src/shared/livegrid.ts`); focus uses grid row placement instead of moving DOM nodes so a playing `<video>` is never re-parented.
- v2 live (fix of a v1 gap): `src/server/main.ts` now calls `liveHub.playerDropped`, `panel.adminDropped` on `playerDropped` and `liveHub.stopAll('resource_stop')` on `onResourceStop`; they were implemented and tested but not wired.
- v2 live: untested glue (needs a real Chromium / FXServer): `src/ui/rtc.ts`, `src/ui/live.ts`, the encoder `setBitrate`, `src/ui/panel/{rtcwatch,livetile,livetab}.ts`, the `app.ts` event wiring, the new CSS, the natives in `src/client/main.ts` (`fxshot:stop`, `fxshot:rtc`, `fxshot_rtc`) and `src/server/main.ts` (`fxshot:rtc`, `fxshot:stop`, `toRtc`).
- live 1080p (2026-12-22): heights gain 1080 and `maxHeight` defaults to 1080. `live.bitrate` is now the rate at 480p; `bitrateForHeight` sets the session ceiling (720p 2.5M, 1080p 4M, capped by the new `live.maxBitrate`), `latentRateFor` scales `bytesPerSecond` alike. `params` to the player carries `bitrate`/`bytesPerSecond` when the ceiling changed (the RTC sender follows too); the op answer carries `bitrate` and the other watchers get a panel event `liveParams`. Votes at the old ceiling are dropped, lower ones kept.
- live 60 fps (2026-12-22): fps gains 60 (`maxFps` default 60, 1.5x bitrate, `maxBitrate` default 6M); the panel confirms 1080p and 60 fps. Player -> server frames are ALWAYS latent now (the 12000-character rule stays for server -> watcher): FXServer allows a client 50 normal events/s and 128 KiB/s and drops it above that. Builds after 27092 also drop a client above `rateLimiter_latentEventFlood_rate` (150/s, burst 175) latent fragments of 2047 bytes, so `relaylimit.ts` caps the relay bitrate there and the player's sender keeps a hard fragment budget (`params.fragmentsPerSecond`; a frame is not encoded while the budget is empty, because encoders overshoot); WebRTC is not affected.
- uploads on limited builds (2026-12-22): clips and replays ALWAYS travel as latent `fxshot:spiece`, photos too when HTTP is blocked, and FiveM paces each latent event on its own, so pieces sent at once multiply the rate. When `latentFragmentLimit` is not null, `fxshot:req` carries `upload.fragmentsPerSecond` (80% of the smaller of the rate and burst convars), a capped `latentBps` and `chunkBytes` <= 64 KiB; the client sends pieces one at a time through `UploadQueue`. While an upload and a live relay run together each gets half (`live` action `budget`, client -> NUI). The clip's stream cap uses the real raw rate, and the request's TTL grows by `slowUploadMs`. The latent thumbnail now rides on the last chunk only. Builds without the limit behave as before. Other resources' latent events are only covered by the 20% headroom.
- embedded live view (2026-12-22, confirmed in game): `dist/embed.html` (src/ui/embed) runs in an iframe of another resource's NUI. SendNuiMessage cannot reach it, so it long-polls the client (`fxshot_embed_poll`, answered later; `EmbedBridge` in src/client/embed.ts) and sends ops with `fxshot_embed` (liveStart/liveStop/liveParams/liveRate only, rid `e.<view>.<n>`); signaling uses `fxshot_rtc` as in the panel. Permissions are the panel's (server side). No poll for 5 s, `pagehide` or a hidden iframe end the view. The server knows one view per admin and player: a second iframe takes over, and the fxshot panel and an iframe cannot watch the same player at once. Address and postMessage format: src/shared/embedparams.ts.
- exports for other resources (2026-12-22): `src/server/control.ts` (`startClip`, `stopClip`, `openPanel`, `watchPlayer`, `stopWatching`, `isBeingWatched`, `getCaptures`, `flagCapture`), local events `fxshot:watchStarted` / `fxshot:watchStopped` from the hub. The callers are trusted, but opening the panel still needs the admin's ACEs. `fxshot:panel:open` has an optional `start {tab, player?}`: an open panel then only moves there. Deliberately not exported: deleting captures, raw frames, starting a watch from the client.
- closing the panel ends its live views in the client (`PanelBridge` remembers every `liveStart`): the page's own `liveStop` calls came after `close` and were dropped, so the player stayed watched. A running recording goes on.
- `fxshot:stop` before the first frame is kept and sent to the NUI 500 ms after that frame (there was no recorder to stop yet, so the stop was lost).
