# fxshot admin panel: visual spec (v2, 2026-12-21)

The first panel looked like a generic web dashboard. Players on FiveM servers know the look of ox_lib (Mantine
dark) and the txAdmin in-game menu. The panel should feel like it belongs next to those: dark, quiet, rounded,
icon-led, with the game still visible around it. No code may be copied from ox_lib/ox_inventory (LGPL/GPL); the
colour values below are Mantine's public dark palette, which ox_lib uses.

## Tokens (CSS custom properties on `#fxp`)

| token | value | use |
|---|---|---|
| `--bg` | `#1A1B1E` | panel body |
| `--bg-2` | `#141517` | sidebar, media stage edges |
| `--surface` | `#25262B` | cards, inputs, default buttons |
| `--surface-2` | `#2C2E33` | hover, selected nav item |
| `--border` | `#373A40` | 1px borders, dividers |
| `--text` | `#C1C2C5` | body text |
| `--text-strong` | `#E9ECEF` | titles, names |
| `--dim` | `#909296` | secondary text |
| `--muted` | `#5C5F66` | placeholders, disabled |
| `--accent` | `#228BE6` (config `panel.accent`, any `#rrggbb`) | primary buttons, focus ring, active nav bar |
| `--accent-soft` | accent at 15 % alpha | selected chips, soft buttons |
| `--green` | `#40C057` | ok, good ping, signed |
| `--yellow` | `#FAB005` | mid ping, warnings |
| `--red` | `#FA5252` | danger, REC, bad ping |
| `--radius` | `8px` panel, `6px` cards/tiles, `4px` inputs/buttons/chips | |

Typography: **Roboto** 400/500/700 (from `@fontsource/roboto`, OFL-1.1; latin + latin-ext subsets so ç ğ ı ö ş ü
render; woff2 inlined as base64 data URLs by the build, no network). Sizes: page title 18/600, section label 11/700
uppercase letter-spacing .06em `--dim`, body 13/400, small 12, numbers `font-variant-numeric: tabular-nums`.

Icons: **Tabler Icons** (`@tabler/icons`, MIT) inline SVG, 18 px default, stroke 1.75, `currentColor`. A build step
reads only the icons the panel uses from node_modules and emits `src/ui/panel/icons.gen.ts`
(`export const ICONS: Record<string, string>` = SVG inner markup); `icon(name, size?)` in dom.ts makes the element.
Icons needed (at least): camera, video, history (replay), eye, broadcast/live, photo, player-play, search, filter,
star / star-filled (flag), trash, shield-check, shield-x, send, link, copy, x, chevron-left/right, refresh,
layout-grid, maximize / minimize, focus, settings-2, users, user, wifi / antenna-bars, clock, file, hash, alert-
triangle, check, info-circle, keyboard, record (circle-filled), square (stop), external-link, dots.

## Shell

- The page behind the panel is a soft vignette (`radial-gradient(ellipse at center, rgba(0,0,0,.25), rgba(0,0,0,
  .55))`) so the game stays visible.
- Panel: centered, `width: min(1280px, 94vw)`, `height: min(780px, 88vh)`, `--bg`, 1px `--border`, radius 8,
  shadow `0 24px 64px rgba(0,0,0,.55)`. Open animation 160 ms: opacity 0 -> 1, scale .97 -> 1 (ease-out); close
  120 ms reverse. Respect `prefers-reduced-motion`.
- **Sidebar** 220 px, `--bg-2`, right border. Top: brand row (24 px accent square with a camera icon, "fxshot",
  version in `--muted` 11 px). Nav items 38 px tall, radius 4, icon + label + right-aligned count pill (players
  online, gallery count loaded so far "24+", live sessions with a pulsing red dot). Active item: `--surface-2`
  background and a 3 px accent bar on the left. Bottom: admin card (avatar initials circle, name, `#id`, small
  permission chips like "Canlı", "Yönet"), then a keyboard hint row: `ESC` kbd chip + "Kapat".
- **Page header** (each page): title + one-line subtitle in `--dim` on the left, actions on the right. 64 px, bottom
  border. Content area scrolls; thin dark scrollbars (6 px, `--border` thumb, transparent track).

## Controls

- Input / select: 36 px, `--surface`, 1px `--border`, radius 4, padding 0 10, leading icon slot (search), focus =
  border accent + `0 0 0 2px var(--accent-soft)`. Custom select arrow (chevron icon), no native look.
- Segmented control (used for kind filter, quality, transport, fps): `--surface` track, 2 px padding, active segment
  `--surface-2` + `--text-strong`, 30 px tall.
- Buttons 34 px, radius 4, 500 weight: `primary` (accent bg, white), `default` (`--surface`, border, hover
  `--surface-2`), `subtle` (transparent, hover `--surface`), `danger` (red text on `rgba(250,82,82,.12)`, hover
  .2), `icon` (34x34 square, subtle by default). Every icon-only button has a tooltip (custom, `--surface-2`, 12 px,
  appears after 300 ms above the element).
- Chips/badges 20 px, radius 4, 11 px 700 uppercase: kind badges (Fotoğraf = blue, Klip = violet `#7950F2`,
  Tekrar = teal `#12B886`, Canlı = red), transport (WEBRTC green, AKTARICI blue), source (neutral).
- Ping pill: dot + number, green < 80, yellow < 150, red otherwise.
- Avatar: 32/40 px circle, initials, background from a hash of the name over 8 Mantine colours at 25 % alpha with
  the solid colour as text.
- Toasts (ox_lib notify feel): bottom-right of the panel, 320 px, `--surface`, radius 6, shadow, left icon in a
  26 px tinted circle (info blue / success green / error red / warning yellow), title 13/500 + description 12
  `--dim`, a 2 px progress line at the bottom counting down, slide-in from the right 160 ms. Clickable when they
  carry an action ("Aç").
- Confirm dialog (delete, stop watching all): modal 380 px centred over the panel, icon, title, text, Cancel +
  Danger buttons; replaces `confirm()`.
- Empty states: 40 px icon in `--muted`, title 14/500, one line of help, optional button.
- Skeletons while loading (shimmer on `--surface` blocks) instead of spinners for lists/grids.

## Pages

### Players
Header: "Oyuncular" + "N çevrimiçi". Actions: search input (280 px, search icon), refresh icon button.
Body: responsive card grid (`repeat(auto-fill, minmax(260px, 1fr))`, gap 10). **Player card** (`--surface`, radius
6, 1px border, padding 12): avatar 40, name (`--text-strong`, ellipsis), `#id` chip, ping pill top-right; second
row small chips: "Tekrar açık" (teal) if replay, "İzleniyor" (red dot) if watched. Bottom row: four icon buttons
(Ekran görüntüsü, Klip, Tekrar, İzle) with tooltips; disabled ones dim. Hover: border `--surface-2` -> accent at
40 %. Clicking the card body opens the **player drawer**.
**Player drawer**: slides in from the right inside the panel (380 px, `--bg`, left border, shadow), header with
avatar, name, id, ping, close button. Sections:
- "Ekran görüntüsü": quality segmented (Düşük/Orta/Yüksek/Maks), button "Çek".
- "Klip": duration (number input with +/- and presets 10/30/60/300 s as small chips, max from limits), quality
  segmented, button "Kaydet" (primary).
- "Tekrar": seconds before (chips 10/20/30 up to limit) + after (0/5/10), button "Gönder".
- "Canlı izle": transport segmented (Otomatik/WebRTC/Aktarıcı, only allowed ones), button "İzle".
- "Sebep" textarea (shared by all actions, 200 chars, counter).
- "Son çekimler": the player's last 6 gallery items as small thumbs (list op with player filter), click -> viewer.
Quick actions on the card use the drawer's last chosen settings (remember per session).

### Settings
`src/ui/panel/settings.ts`, needs `fxshot.settings`. The list of settings, their type and range is `src/shared/settings.ts`;
the server keeps the overrides in the resource KVP `settings` (`src/server/settings.ts`) and merges them over config.json into
the one live `Config` object. A value equal to the file's is no override. Text starting with `convar:` is refused, so
the panel cannot read a secret.

### Gallery
Admins with `manage` see "N kayıt, X GB" as the subtitle, a "Temizle" button (src/ui/panel/cleanup.ts), and above
`retention.warnTotalBytes` a yellow bar plus a mark in the sidebar. Bulk delete is two steps: the server's preview, then the
same filter with the preview's `until` / `through`, so nothing the admin did not see is deleted (src/shared/cleanup.ts). The gear button sets the warning limit for all admins; it is
the setting `retention.warnTotalBytes` (see Settings).
Header: "Galeri" + "Tüm çekimler, en yeni önce". Toolbar under the header (sticky): search (player name/id or
reason), kind segmented (Tümü / Fotoğraf / Klip / Tekrar), source select, "Yıldızlı" toggle button (star icon),
refresh. Grid: `repeat(auto-fill, minmax(220px, 1fr))`, gap 10, **grouped by day** with sticky small headers
("Bugün", "Dün", "18 Aralık Pazartesi"). **Card**: 16:9 thumb (radius 6, `object-fit: cover`, `--bg-2`
placeholder with kind icon if no thumb), top-left kind badge, top-right duration chip (videos) or resolution
(images), star top-right corner if flagged (yellow), bottom gradient overlay with player name (500) and time
(`HH:MM`, `--dim`). Hover: lift (translateY -2px), border accent 40 %, a centred play icon for videos. Infinite
scroll with skeleton cards at the end. Keyboard: arrows move a focus ring, Enter opens.

### Viewer
Full-panel overlay (covers the content area and sidebar) with `rgba(10,11,13,.96)` background:
- Left: media stage (black, centred media, `max-width/height: 100%`), custom thin progress bar on top while a file
  streams ("Yükleniyor 12.4 / 48.0 MB"), prev / next round icon buttons on the stage edges (also ← / →), close X
  top-right (also ESC).
- Right: 340 px info column (`--bg`, left border), header: kind badge + title ("Klip · Player1") + star toggle.
  Sections with uppercase labels: **Bilgiler** (key/value rows with icons: oyuncu with avatar, zaman (full date +
  relative), boyut, çözünürlük, süre, kaynak, isteyen, sebep), **Hedefler** (one row per target: name, ok/fail
  icon, link with copy button), **Bütünlük** (sha256 short in mono + copy, "İmzalı" chip, Doğrula button showing a
  result chip shield-check green / shield-x red). Bottom sticky action bar: Gönder (target select + send), Bağlantıyı
  kopyala, Canlı izle (if the player is online), Sil (danger, confirm dialog).

### Live
Header: "Canlı" + "N / max izleniyor". Actions: player select (with avatars), transport segmented, "İzle"
primary, layout buttons (grid / focus), "Geniş" toggle (hides the sidebar).
Tiles (`--bg-2`, radius 6, overflow hidden), video fills the tile (16:9 box, letterboxed):
- Overlay top-left: avatar 24 + name + transport chip; top-right: REC chip (red, pulsing dot, `mm:ss`) while
  recording.
- Overlay bottom (shown on hover, always shown when focused): translucent bar `rgba(20,21,23,.8)` with stats
  (fps, kbit/s, gecikme or RTT, kayıp, resolution) in 12 px tabular numbers, then controls: quality segmented
  (240/360/480/720/1080), fps segmented (10/15/30/60; 1080p and 60 fps ask for confirmation), icon buttons Kaydet/Durdur (record/square), Ekran görüntüsü, Odakla,
  Kapat.
- Connecting state: skeleton shimmer + "Bağlanıyor… (WebRTC)" + spinner; fallback shows a toast "WebRTC
  bağlanamadı, aktarıcıya geçildi".
- Empty: big broadcast icon, "Kimseyi izlemiyorsun", button "Oyuncular'a git".

## Behaviour that must not change
All RPC ops, media streaming, live/rtc/ABR logic, permissions gating and i18n keys' meaning stay as they are;
this is a presentation rewrite. New strings go through i18n (en + tr, natural Turkish).
