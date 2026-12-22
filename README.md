# fxshot

Screenshots and short video clips for FiveM. fxshot is a drop-in replacement for
[screenshot-basic](https://github.com/citizenfx/screenshot-basic) and adds real quality control, clips, a HUD on/off
switch, Discord/HTTP delivery from the server, and a locked-down upload endpoint.

**[Documentation](https://ardaozgun.com/docs/fxshot/)** · **[Download](https://github.com/ardazgn/fxshot/releases/latest)** · [Türkçe](README.tr.md)

> **Status: 0.3.0 beta.** Used in game on one test server: screenshots, clips up to 5 minutes, Discord and disk
> targets, `/report`, the admin panel, live view, the embedded live view and the server exports (`startClip`,
> `watchPlayer`, `getCaptures` and the rest of that group).
>
> **Not confirmed in game yet:** the Settings tab (new in 0.3.0), live view between two PCs on different internet connections, bulk
> delete and the storage warning, renewing expired Discord links, S3/R2 targets, and servers with many players
> capturing or watching at once. The [checklist](docs/OYUN-ICI-TEST.md) (Turkish) lists every in-game check. Bug
> reports are welcome.

## What it can and cannot capture

| | |
|---|---|
| Game frame at the game's own resolution | Yes |
| GTA's own HUD (radar, health, `DrawText`, scaleform, pause menu) | Included by default; `hud = false` hides it for the capture |
| NUI (HTML UIs: phone, inventory, chat, HUD resources) | **No.** FiveM copies the frame *before* NUI is drawn, each resource's NUI is a separate cross-origin frame, and FiveM blocks desktop capture. No resource can capture NUI pixel-exactly. |
| Clips | Yes, WebM (VP9/VP8), **no audio** (NUI cannot access game audio) |
| Tamper-proof anti-cheat evidence | No. The capture runs on the player's PC; a cheater who controls the client can block or fake it. fxshot reports timeouts, blank frames and a frame hash (to spot a repeated frame) as signals. |
| GTA V Enhanced with DLSS | FiveM's game view is currently broken there ([citizenfx/rfc#156](https://github.com/citizenfx/rfc/discussions/156)); If the frame never arrives fxshot returns `capture_unavailable`; a black frame is flagged `blank = true`. |

## Install

1. Put the `fxshot` folder in `resources/` (use the release zip or this repo; `dist/` is prebuilt, no yarn/webpack).
2. **Move the `screenshot-basic` folder out of `resources/`.** Not ensuring it is not enough: a resource with
   `dependency 'screenshot-basic'` that starts before fxshot will start the real one (and its webpack build) instead.
   fxshot `provide`s it and answers `exports['screenshot-basic']` calls, so your existing resources keep working
   without edits. If the folder is still there, fxshot warns at startup; if it is running, fxshot does not take over
   its exports.
3. `server.cfg`:
   ```cfg
   ensure fxshot
   # optional: secrets stay in server.cfg, config.json only names them
   set fxshot_webhook_reports "https://discord.com/api/webhooks/..."
   # allow admins to use /fxshot and /fxclip
   add_ace group.admin command.fxshot allow
   add_ace group.admin command.fxclip allow
   ```

## screenshot-basic compatibility

These keep screenshot-basic's exact signatures and defaults (`encoding = 'jpg'`, `quality = 0.92`):

```lua
-- client
exports['screenshot-basic']:requestScreenshot(function(dataUri) end)
exports['screenshot-basic']:requestScreenshotUpload('https://example.com/upload', 'files[]', function(responseText) end)
-- server
exports['screenshot-basic']:requestClientScreenshot(source, { fileName = 'cache/shot.jpg' }, function(err, data) end)
```

One difference: `fileName` must stay inside `compatFileNameRoot` (default `captures/` in the fxshot folder; FXServer's Node runtime does not let resources write outside resource folders).
Paths that escape it (`..`, absolute paths) or have a non-image extension are rejected with `bad_request`.

## New API

### Server

```lua
exports.fxshot:requestScreenshot(playerId, {
  encoding = 'webp',       -- 'png' | 'jpg' | 'webp' (default: config defaultImage, PNG)
  quality = 'high',        -- 'low' | 'medium' | 'high' | 'max' or 0..1, see "Quality" below
  maxWidth = 1920,         -- or width / height / maxHeight / scale (never upscales)
  crop = { x = 0.25, y = 0.25, w = 0.5, h = 0.5 }, -- fractions, or pixels if any value > 1
  hud = false,             -- hide GTA's HUD for the capture
  target = { 'disk', 'reports' }, -- 'callback' | 'disk' | a target name from config.json
  reason = 'Player report #42',   -- shown in the Discord embed
}, function(err, result)
  -- err: nil, or 'timeout' | 'busy' | 'rate_limited' | 'capture_unavailable' | ...
  -- result: { kind, mime, bytes, width, height, blank, placeholder, hash, path, url, urls, data, targets }
end)

exports.fxshot:requestClip(playerId, {
  duration = 10, fps = 30, height = 1080, -- server limits in config.json apply
  quality = 'high',                       -- 'low' | 'medium' | 'high' | 'max' or 0..1
  maxBytes = 20 * 1024 * 1024,            -- size cap: bitrate is lowered to fit
  target = 'reports',
}, function(err, result) end)
```

#### Quality

Every image and video export takes `quality`: a preset or a number from 0 to 1.

| Preset | Image (jpg/webp encoder quality) | Video bitrate (x the default 0.3 bits/pixel/frame) | 1080p30 |
|---|---|---|---|
| `low` | 0.6 | 0.4x | ~7.5 Mbit/s |
| `medium` | 0.8 | 0.65x | ~12 Mbit/s |
| `high` (default) | 0.92 | 1x | ~18.7 Mbit/s |
| `max` | 1.0 | 1.6x (capped at 20 Mbit/s) | 20 Mbit/s |

- Images: PNG is lossless and ignores `quality`. If you set `quality` but no `encoding`, fxshot uses JPEG, or PNG
  for `max`. The screenshot-basic exports keep their own number-only `quality`; presets work there too.
- Video: numbers between presets are interpolated (0.75 = `high`). The size cap still wins: `maxBytes` (default
  `defaultClip.maxBytes`, `"auto"`: the smallest target limit, else `maxVideoBytes`) lowers the bitrate so the clip fits, so at 1080p30 for 10 s anything above
  ~12 Mbit/s is cut to that. For `max`, also raise `maxBytes` (Discord targets take at most 20 MiB). Resolution and
  fps (`height`, `fps`) are separate options.
- Defaults come from `config.json`: `defaultImage.quality` and `defaultClip.quality` (both accept the presets).

```lua
exports.fxshot:requestReplay(playerId, { before = 30, after = 5, target = 'reports' }, function(err, result) end)
-- the last `before` seconds from the player's replay buffer (config `replay.enabled`), plus `after` seconds
exports.fxshot:report(playerId, 'text')              -- same flow as /report, for your own report UI
exports.fxshot:verify('2026-12-16_..._shot_ab12cd.png', function(r) print(r.ok, r.reason) end)  -- id or file name
```

`watermark` works in every image, clip and replay request: `false` (off), `true` (the configured text) or a custom
template string such as `'Case 42: {name} #{id} {time}'`.

Other resources can listen to `AddEventHandler('fxshot:captured', function(info) end)` (server, local event).

#### Start and stop a clip

```lua
local clip = exports.fxshot:startClip(playerId, { duration = 60, target = 'reports' }, function(err, result) end)
-- clip: its id, or nil when it did not start (the callback has the reason)
exports.fxshot:stopClip(clip)      -- or stopClip(playerId); the callback then gets the finished clip
```

`duration` is the longest it may run (default `maxClipSeconds`). Keep it close to what you need: the bitrate is planned
so that the full length fits `maxBytes`.

#### Watching and the panel

```lua
exports.fxshot:openPanel(adminId, { tab = 'gallery', player = 12 })  -- tab: 'players' | 'gallery' | 'live'; both optional
exports.fxshot:watchPlayer(adminId, playerId)     -- opens the panel on the live view of that player
exports.fxshot:stopWatching(adminId, playerId)    -- without playerId: everything that admin watches
exports.fxshot:isBeingWatched(playerId)           -- true / false
```

All of them return `true` or `false`; the server console says why a panel did not open. The admin still needs the
permissions `fxshot.panel` and `fxshot.live`: an export cannot open the panel for somebody without them.

```lua
AddEventHandler('fxshot:watchStarted', function(info) end)  -- { player, watcher }
AddEventHandler('fxshot:watchStopped', function(info) end)  -- { player, watcher, reason, seconds }
```

`reason`: `stopped`, `closed` (`stopWatching`), `timeout` (`live.maxMinutes`), `player_dropped`, `watcher_dropped` or
`resource_stop`. An embedded view that is hidden and shown again stops and starts, so it sends both events.

#### Saved captures

```lua
exports.fxshot:getCaptures({ player = 12, kind = 'video', limit = 20 }, function(err, page)
  for _, c in ipairs(page.items) do print(c.id, c.time, c.player.name, c.path) end
  -- page.next: pass it as `before` to get the next page; nil on the last one
end)
exports.fxshot:flagCapture(id, true, function(err, capture) end)   -- id or file name; false removes the flag
```

Filters, all optional: `player` (id, license or part of the name), `kind` (`image`/`video`/`replay`), `source`, `flagged`,
`text`, `before`, `limit` (default 50, at most 200). Newest first.

These exports are for server scripts. Check your own permissions before you call them for a player.

**Large results.** `result.data` (a data URI, `callback` target) is only filled for images up to 32 MiB. Above that,
and for every clip or replay, the result carries `path`, the absolute path of the saved file: a `callback` request
for a bigger image is saved to `saveDir` and gives `path` instead of `data`. `result.sha256` and `result.sig` (when
signing is on) identify the stored file. The screenshot-basic compat exports behave exactly as before.

### Client

```lua
exports.fxshot:screenshot({ encoding = 'webp', quality = 1.0, hud = false }, function(err, result)
  -- result.data is a data URI (or set url/field/headers to upload it yourself, like requestScreenshotUpload)
end)
exports.fxshot:clip({ duration = 5, quality = 'max', maxBytes = 30 * 1024 * 1024 }, function(err, result) end)
local id = exports.fxshot:startRecording({ duration = 30 })   -- duration is the upper bound
exports.fxshot:stopRecording(function(err, result) end)
local caps = exports.fxshot:getCapabilities() -- { webgl2, bindPath, imageMimes, videoMimes, cef }
```

Client-side uploads go only to a URL you pass, never to the server's Discord/HTTP targets (their URLs never leave the
server). Do not send image data through server events; use the server API instead.

### Commands

`/fxshot <playerId> [target] [quality]` and `/fxclip <playerId> [seconds] [target] [quality] [size]`, ACE-restricted.
After the player id the arguments can come in any order: a number is the clip length in seconds, `low`/`medium`/`high`/
`max` is the quality, `30mb` or `800kb` is the clip size cap (`maxBytes`, at most `maxVideoBytes`), anything else is the
target. Examples: `/fxshot 1 medium`, `/fxclip 1 15 max 30mb`, `/fxclip 1 reports low`. Results go to the console and
to the admin's chat.

`/fxreplay <playerId> [before] [after] [target...]` saves the last `before` seconds (default `replay.seconds`) of the
player's replay buffer plus `after` seconds (default 0, at most `replay.maxAfterSeconds`); the first number is
`before`, the second `after`, every other word is a target (`/fxreplay 3 20 5 reports archive`). If the replay buffer
is not enabled the command says so and the player's client is never contacted.

`/fxverify <capture id or file name>` re-hashes the stored file and checks it against the catalog and its signature
(see "Evidence: hash, signature, verify").

`/report <text>` (command name `report.command`; open to every player, off unless `report.enabled`): see "Reports".

All of these are `ACE restricted` except `/report`:
```cfg
add_ace group.admin command.fxreplay allow
add_ace group.admin command.fxverify allow
```

## config.json

| Key | Default | Meaning |
|---|---|---|
| `saveDir` | `captures` | Where the `disk` target writes. Relative paths are inside the fxshot folder; `@other-resource/dir` writes into another resource (needs `add_filesystem_permission fxshot write other-resource` in server.cfg). FXServer's Node runtime blocks writes outside resource folders. |
| `compatFileNameRoot` | `captures` | Root for screenshot-basic's `fileName`, same rules |
| `maxImageBytes` / `maxVideoBytes` | 15 MiB / 50 MiB | Upload size limits. `maxVideoBytes` may go up to 1 GiB |
| `maxClipSeconds`, `maxFps`, `maxVideoHeight` | 30, 60, 1080 | Clip limits. `maxClipSeconds` may go up to 600 (10 minutes) |
| `defaultClip` | 10 s, 30 fps, 1080p, `maxBytes` `"auto"`, quality `high` | Used when a request does not say. `maxBytes: "auto"` means: the smallest `maxBytes` of the request's named targets (Discord: 20 MiB), else `maxVideoBytes`. A number is a fixed size cap |
| `defaultImage` | `png`, 0.92 | Format for `/fxshot` and fxshot's own `requestScreenshot` when the caller does not set one. PNG is a lossless copy of the game frame (about 2-4 MB at 1080p); `jpg`/`webp` are smaller but lossy. The screenshot-basic exports keep `jpg` 0.92. |
| `requestTimeoutSeconds` | 20 | Clips get duration + 40 s on top |
| `rateLimit` | 6 images/min, 2 clips/min per player, 32 pending | Abuse limits |
| `upload.mode` | `auto` | `http` (chunked to the server's HTTP handler), `latent` (latent events), `auto` (HTTP, falls back to latent). NUI pages are https and FXServer is plain http, so the browser blocks HTTP as mixed content unless the server is on loopback (127.0.0.1); `auto` then goes straight to latent |
| `targets` | `reports` (discord), `archive` (http) | Named destinations. Any string can be `convar:<name>` |
| `commands` | enabled | Command names (`screenshot`, `clip`, `replay`, `verify`) and default target |
| `locale` | `en` | `en` or `tr`: command replies (and later the panel) |
| `retention` | 30 days, `20gb`, keep flagged, warn at `10gb` | Old captures are deleted at startup and every hour. `days` 0 = keep forever, `maxTotalBytes` accepts `"20gb"`/`"500mb"`/bytes, 0 = unlimited. Oldest first; flagged captures are skipped while `keepFlagged`. The panel shows a warning above `warnTotalBytes` (0 = never); keep it below `maxTotalBytes`. A limit set in the panel wins over this one |
| `signing` | `{ "enabled": true }` | HMAC signature in the catalog, see below |
| `thumbnails` | `true` | JPEG thumbnail (320x180) next to each saved file (`<file>.thumb.jpg`, or `captures/.thumbs/<id>.jpg` when nothing was saved) |
| `watermark` | off; `{server} \| {date} \| #{id} {name}`, `bottom-right`, opacity 0.7, size 0.022 | Text drawn into every image, clip and replay. `{server}` = `sv_projectName`/`sv_hostname` (colour codes removed), `{id}` `{name}` = the captured player, `{date}` `{time}` = the player's local time, filled in by the NUI. Per request `watermark = false | true | "template"` overrides `enabled` |
| `replay` | off; 30 s buffer, 20 fps, 540p, `bitrate` 0 (= automatic), keyframe 1 s, 10 s after, hud true | The always-on replay buffer in each player's NUI (`seconds` 5-120, `fps` 5-30, `height` 240-1080, `maxAfterSeconds` 0-30) |
| `live` | see "Live view" | Live view transport, quality caps, ICE servers |
| `panel` | see `config.json` | Admin panel: `command`, `pageSize`, `mediaBytesPerSecond`, `targets`, `accent` (panel highlight colour, `#rrggbb`, default `#228be6`) |
| `report` | off; `/report`, targets `["reports"]`, 30 s replay, screenshot on, cooldown 120 s | See "Reports" |

A target whose convar is empty is disabled. Discord's file limit is 20 MiB (higher with boosts); set the target's
`maxBytes` to match your server.

### Long clips

Clips requested by the server (`requestClip`, `/fxclip`) stream to the server piece by piece while they are being
recorded, over latent events, so the player's browser never holds the whole clip and there is no long upload at the
end. That is what allows clips up to 10 minutes. Clips started on the client (`clip`, `startRecording`) with
callback/url delivery are still buffered.

- For 5-minute clips use `maxClipSeconds` 300, `maxVideoBytes` about 512 MiB (`536870912`), and 720p or quality `medium`.
- The bitrate of a streamed clip is capped so the player's upload queue never holds more than about 30 s of data;
  the cap is tied to `upload.latentBytesPerSecond` (1 MiB/s by default, about 8 Mbit/s for a 5-minute clip). Raise it
  (for example to 2-4 MiB/s) for better long-clip quality if your players' upload bandwidth allows.
- Discord targets still take at most 20 MiB, so a clip sent there is limited by that, however long it is (see
  [`overflow`](#s3--cloudflare-r2)). The server does not hold a clip in memory: every piece is written at its byte offset into
  `captures/.tmp/<id>.part`; when the clip is complete the file gets its WebM duration, is hashed and is moved to its
  final name (leftover `.tmp` files are removed at startup).

### Upload speed on newer FXServer builds

FXServer builds after 27092 drop a player who sends more than 150 latent event fragments per second (about 300 KB/s).
fxshot detects such a build and stays below the limit: clips and photos upload at about 180 KiB/s, long clips get a
lower bitrate (a 60 s clip about 2 Mbit/s), requests wait longer before they time out, and an upload shares the
budget with a live view that runs over the relay. A warning at start says so. For full speed add this to server.cfg
(it loosens the limit for every resource):

```
set rateLimiter_latentEventFlood_rate 1000
set rateLimiter_latentEventFlood_burst 1000
```

Older builds are not affected. If other resources on your server also send large latent events from clients, raise
the limit in any case: fxshot only leaves 20% of it free.

## Targets

| `type` | Keys |
|---|---|
| `discord` | `webhook`, `maxBytes` (20 MiB), optional `overflow`: name of an `s3` target |
| `http` | `url`, `field`, `headers`, `maxBytes` |
| `s3` | `endpoint`, `region` (`auto` for R2), `bucket`, `accessKeyId`, `secretAccessKey`, `prefix`, `publicBaseUrl`, `presignSeconds` (up to 604800), `maxBytes` (1 GiB) |

### S3 / Cloudflare R2

```json
"targets": {
  "r2": {
    "type": "s3",
    "endpoint": "https://<account>.r2.cloudflarestorage.com",
    "region": "auto",
    "bucket": "fxshot",
    "accessKeyId": "convar:fxshot_s3_key",
    "secretAccessKey": "convar:fxshot_s3_secret",
    "prefix": "evidence/",
    "publicBaseUrl": "",
    "presignSeconds": 604800
  },
  "reports": { "type": "discord", "webhook": "convar:fxshot_webhook_reports", "overflow": "r2" }
}
```

One streamed `PUT` per capture (path style `endpoint/bucket/prefix+name`, AWS Signature V4 written with `node:crypto`,
no SDK), the body streams from the file and `x-amz-content-sha256` is the file's sha256. The result link is
`publicBaseUrl + name` when you set one, otherwise a presigned GET link that works for `presignSeconds` (maximum 7
days, an S3 limit). Works with AWS S3, R2 and MinIO (`http://` endpoints are accepted for local MinIO).

**Discord overflow.** Discord rejects files above its limit. With `"overflow": "<s3 target>"` a bigger file is uploaded
to that target (once, even if the target is also listed) and the Discord message carries the link plus the thumbnail
instead of the file. Without `overflow` a too-large file is skipped for that target with a warning, as before.

## Evidence: hash, signature, verify

Every stored capture gets a sha256 of the final file and an entry in `captures/catalog.ndjson` (id, time, player,
source `command`/`export`/`compat`/`replay`/`report`, who asked, reason, targets and URLs, hash, flags). With
`signing.enabled` the entry also carries `sig = HMAC-SHA256(secret, sha256 | id | time)`. The secret is the convar
`fxshot_sign_secret`, or else a random value fxshot creates once and keeps in the server's KVP storage. Discord
messages show `sha256:<first 16>` in the footer.

`/fxverify <id or file name>` and `exports.fxshot:verify(idOrPath)` re-hash the file and check the catalog entry and the
signature.

**What this proves:** the file has not been changed since the server stored it, and the catalog entry (player, time,
reason) is the one the server wrote. **What it does not prove:** that the game screen itself was not manipulated on
the player's PC; the capture is made by the player's client. If you change the secret, old signatures stop verifying.

The catalog is append-only (flag/delete are written as update lines) and is compacted at startup when more than 30 %
of its lines are updates. Retention (`retention`) deletes by age and by total size; deleted entries are logged in one
summary line.

## Reports

With `report.enabled` every player can use `/report <text>` (wait `cooldownSeconds` between reports). fxshot takes a
screenshot (`report.screenshot`) and, if the replay buffer is running for that player, a replay of `report.replaySeconds`
seconds, sends both to `report.targets` with the text as reason, and stores them in the catalog
(`source: report`). With `report.flag` (default true) they arrive starred, so retention and Clean up keep them until you
remove the star. Without a running replay buffer the report is a screenshot only. The player gets a chat
reply in your `locale`. Other resources call `exports.fxshot:report(playerId, text)`.

## Admin panel

`/fxpanel` (config `panel.command`) opens an in-game panel for players with the ACE `fxshot.panel`. Give permissions in `server.cfg`:

```
add_ace group.admin fxshot.panel allow     # open the panel, browse the gallery, verify
add_ace group.admin fxshot.capture allow   # screenshot / clip / replay from the Players tab
add_ace group.admin fxshot.live allow      # live view
add_ace group.admin fxshot.manage allow    # flag, unflag, delete, clean up, send to a target
add_ace group.admin fxshot.settings allow  # change server settings in the panel
```

The server checks the ACE of every action; the panel only hides what you may not do. ESC closes the viewer first, then the panel. Closing the panel ends its live views; a recording started there goes on. `panel.accent` (`#rrggbb`) sets the highlight colour.

- **Players**: a card per player with quick Screenshot, Clip, Replay and Watch buttons; click a card for the player drawer (quality, clip seconds, replay window, transport, reason, last captures). An optional reason is stored with the capture (source `panel`, you as `by`). Captures go to `panel.targets` (default `["disk"]`); a toast opens the result when it arrives.
- **Gallery**: filter by player (id or name), kind, source, flagged; thumbnails load more as you scroll. The viewer shows image or video, metadata, targets with links, SHA-256 with a Verify button, and Flag, Delete, Send to target, Copy link (https links only).
- Captures that went only to Discord (reports, for example) play in the viewer straight from Discord. Discord's links expire after about a day; fxshot renews them through the same webhook. It stops working when the message or the webhook is deleted, and Verify needs the file on the server: add `"disk"` to the targets to keep a copy.
- **Clean up** (Gallery, needs `fxshot.manage`): delete many captures at once by player, kind, age and amount (the oldest 10/50/100, the oldest until 1/5/10 GB are freed, or everything that matches). It shows what would go before you confirm; starred captures stay unless you say otherwise. Copies on Discord or other targets are not touched.
- **Live**: watch up to `live.maxWatchPerAdmin` players at once in a grid, with quality selector, adaptive bitrate, WebRTC or relay transport, and recording. See [Live view](#live-view).
- **Settings** (needs `fxshot.settings`): instant replay, reports, clip and screenshot defaults, live view limits, storage and watermark. Saving applies at once, for everybody, without a restart. `config.json` is never written: what is set here is stored separately and counts instead of the file, also after a restart. The arrow button next to a changed setting goes back to the file's value. The panel asks first when a change makes the players' PCs work more or lets the automatic deletion remove captures, and the server console logs who changed what. Webhooks, S3 keys, targets, folders and command names are only in `config.json` and never reach the panel.

Media streaming: files are sent from the server over latent events at `panel.mediaBytesPerSecond` (default 4 MiB/s), 256 KiB pieces, one transfer per admin. Videos start playing after about 1 MiB; a 400 MB clip takes about 100 s to arrive fully. If an entry was uploaded to an S3/R2 target with an https link, the panel loads that link directly instead.

## Live view

**The player is not told** (unless `live.notifyPlayer` is set: then a chat message says so when somebody starts to watch). Every watched player's PC draws its own live canvas at
`live.height`/`live.fps` (default 480p, 15 fps) and sends it to the watching admins. `live.maxSessions` (watched
players on the server), `live.maxMinutes` and `live.maxWatchPerAdmin` (tiles per admin, 1-9) limit it; a session ends
when the player or the last watcher leaves.

### Transports (`live.transport`)

| Value | What happens |
|---|---|
| `relay` (default) | The player encodes VP8/VP9 with WebCodecs and the server relays the frames to each watcher through FiveM events. Nobody learns anybody's IP address. Costs one stream up per watched player plus one stream down per watcher on the server's connection. |
| `webrtc` | The player sends the live canvas to each watcher peer-to-peer over WebRTC. The server only passes the signaling messages (size and count limited, forwarded only between the two peers). The admin can still pick `relay` in the Live tab. |
| `auto` | Like `webrtc`, but if the connection is not up within `live.rtcTimeoutSeconds` (default 6) the watcher falls back to the relay by itself. |

> **IP address warning.** WebRTC is peer-to-peer: **the player and the admin see each other's public IP address**
> (it is part of the ICE candidates they exchange). `relay` never does that. If your players must not learn an admin's IP address, keep `relay`, or use a TURN server and set
> `"iceTransportPolicy": "relay"` so only the TURN server's address is ever exposed.

ICE servers (STUN/TURN) are plain WebRTC configuration and are sent to the player and the admin, so the credentials of
a TURN server reach the player's game client. Use credentials that are only good for relaying and rotate them if you
worry about it. A secret can be a convar: `"credential": "convar:turn_secret"` (set `set turn_secret "..."` in
`server.cfg`; an unset convar drops that entry with a warning, the value is never logged).

```json
"live": {
  "transport": "auto",
  "iceTransportPolicy": "all",
  "rtcTimeoutSeconds": 6,
  "iceServers": [
    { "urls": "stun:stun.cloudflare.com:3478" },
    { "urls": ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"],
      "username": "convar:turn_user", "credential": "convar:turn_secret" }
  ]
}
```

At most 8 servers; `urls` must start with `stun:`, `stuns:`, `turn:` or `turns:`; a `turn:` entry needs a username and a
credential. The default is one public STUN server (`stun:stun.cloudflare.com:3478`).

### Quality, adaptive bitrate, recording, grid

- **Quality selector**: every tile has a resolution menu (240p/360p/480p/720p/1080p, capped by `live.maxHeight`) and a frame-rate menu (10/15/30/60 fps, capped by `live.maxFps`). The stream of one player is shared by all of its watchers, so the last choice wins for everybody. The bitrate follows the resolution: `live.bitrate` (default 900 kbit/s) is the rate at 480p, 720p gets about 2.5 Mbit/s and 1080p 4 Mbit/s, 60 fps 1.5x of that, never above `live.maxBitrate`. The panel asks before it switches to 1080p or 60 fps. FXServer builds after 27092 drop a client that sends more than 150 latent fragments per second; on those builds the relay (not WebRTC) stays at about 1 Mbit/s, see [Upload speed on newer FXServer builds](#upload-speed-on-newer-fxserver-builds). The watched player uploads this, so use 1080p for a closer look rather than all the time. `bytesPerSecond` (relay) grows in the same proportion.
- **Adaptive bitrate** (relay only; WebRTC adapts by itself): each relay watcher measures the delay that builds up in the queue. Above 700 ms (or after a lost frame) it asks for 0.7x the bitrate; after 8 s below 250 ms it asks for 1.15x, at most one change per 2 s. The server uses the lowest recent request of all relay watchers, kept between `live.minBitrate` (default 150 kbit/s) and the ceiling of the current resolution.
- **Record from live**: the Record button in a tile starts a normal clip of that player (`maxClipSeconds` long, `panel.targets`, source `panel`, reason "live recording") at normal clip quality, independent of the live stream; the same button then stops it early and the clip is saved. Screenshot takes a normal screenshot. Both need `fxshot.capture` as well as `fxshot.live`.
- **Grid**: 1 tile fills the view, 2 sit side by side, 3-4 make 2x2, up to 9 make 3x3. Focus (or a double click) makes one tile big with the others in a strip; Wide hides the sidebar. Watching from the Players tab adds a tile (or focuses the one that is already open).

Config keys: `transport`, `iceServers`, `iceTransportPolicy` (`all`/`relay`), `rtcTimeoutSeconds` (2-30), `maxHeight` (144-1080, default 1080), `maxFps` (1-60, default 60), `minBitrate` (50k-`bitrate`), `maxBitrate` (`bitrate`-8M, default 6M), `maxWatchPerAdmin` (1-9, default 4), next to `enabled`, `fps`, `height`, `bitrate`, `keyframeSeconds`, `maxSessions`, `maxMinutes`, `bytesPerSecond`, `notifyPlayer`.

### Embed the live view in your own panel

Any in-game NUI page can show the live view in an iframe. fxshot does the video, the quality and the reconnecting:

```html
<iframe src="https://cfx-nui-fxshot/dist/embed.html?player=12&height=720&fps=30" allow="autoplay"></iframe>
```

| Parameter | Meaning |
|---|---|
| `player` | server id to watch; leave it out and send `fxshot:play` later |
| `height`, `fps` | quality, capped by `live.maxHeight` / `live.maxFps` |
| `transport` | `relay`, `webrtc` or `auto` (when `live.transport` allows it) |
| `fit` | `contain` (default) or `cover` |
| `stats=1` | shows resolution, FPS and bitrate in the picture |

Control it and listen to it with messages:

```js
const send = (m) => frame.contentWindow.postMessage(m, 'https://cfx-nui-fxshot');
send({ type: 'fxshot:play', player: 12, height: 720, fps: 30 });
send({ type: 'fxshot:quality', height: 1080 });
send({ type: 'fxshot:stop' });

addEventListener('message', (e) => {
  if (e.source !== frame.contentWindow || e.data.type !== 'fxshot') return;
  const m = e.data;
  // m.event: 'ready' | 'state' (m.state: idle, connecting, playing, paused, ended, error) | 'stats' | 'quality' | 'key'
  if (m.event === 'key' && m.key === 'Escape') closeMyPanel(); // key presses inside the iframe
});
```

- The person who looks needs `fxshot.panel` and `fxshot.live`; the fxshot server checks it, your panel does not have to.
- Hiding the iframe pauses the view, showing it resumes, removing it ends it.
- One admin has one view per player: a second iframe for the same player takes over. Do not watch the same player in
  fxshot's own panel and in an iframe at the same time.
- 1080p and 60 fps cost the watched player upload; the embedded view does not ask before it switches to them.
- If you renamed the resource folder, use that name instead of `fxshot` in the address.

## Security

- Upload tokens are random (128-bit), single-use, bound to the player and expire. Unknown tokens are rejected before the
  body is read. Chunks are size-limited and must arrive in order; the finished file must match its PNG/JPEG/WebP/WebM
  signature. Stream pieces are range-checked (no overlaps, no gaps, never above `maxVideoBytes`).
- CORS is only allowed for fxshot's own NUI origin.
- The server never sends requests to URLs or headers chosen by a client.
- Webhook URLs, S3 secret keys and presigned signatures are redacted from logs.
- Per-player busy check and rate limits, a global cap on pending uploads, timeouts everywhere.
- Captures contain only the game frame, never the desktop. Tell your players that screenshots can be taken, and how
  long you keep them.

## Performance

- Idle, `resmon` shows about 0.01-0.02 ms. That is FiveM's JavaScript runtime, which runs once per frame in every
  JavaScript resource; fxshot itself draws nothing until the first capture. (After the first capture FiveM keeps
  copying the frame for the game-view texture every frame; that copy is FiveM's own and is cheap.)
- Instant replay is not idle: while `replay.enabled` is on, every player's PC records all the time. That work happens in
  the browser process, so `resmon` does not show it. If players lose FPS, lower `replay.fps` and `replay.height`
  or turn it off.
- Screenshots are encoded asynchronously in the browser process; the game frame is not blocked.
- Clips are encoded in software on the player's PC (FiveM disables hardware video encoding). 1080p30 is the default
  (about 10-12 Mbit/s, ~12-15 MB per 10 s); it recorded without dropped frames on an RTX 4060 laptop. On weak CPUs
  set `defaultClip.height` to 720. 60 fps costs about twice as much.

## Build from source

```
npm install
npm test
npm run build      # writes dist/
npm run package    # writes release/fxshot-<version>.zip
```

TypeScript, esbuild, vitest. The server has no runtime dependencies.

## License

MIT © Arda Özgün
