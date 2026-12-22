// Live tab (DESIGN 9.10.5): a grid of up to `maxWatchPerAdmin` tiles, one per watched player. GLUE CODE (DOM); the
// layout choice is pure (src/shared/livegrid.ts) and the per-tile logic lives in livetile.ts.
import { allowedTransports } from '../../shared/livetransport';
import type { LiveTransport } from '../../shared/livetransport';
import type { PanelPlayer } from '../../shared/panelops';
import { chooseLayout } from '../../shared/livegrid';
import type { LiveFrame } from '../../shared/protocol';
import { parseSignal } from '../../shared/signaling';
import type { Signal } from '../../shared/signaling';
import { errText, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { Dropdown, Segmented, btn, emptyState, h, pageHeader, setBtnIcon, setDisabled, tip } from './dom';
import { LiveTile } from './livetile';
import type { TileAnswer } from './livetile';
import { liveSupported } from './livewatch';
import { rtcSupported } from './rtcwatch';

/** Signals that arrive before their tile exists (the player's offer can beat the `liveStart` answer). */
const MAX_PENDING_SIGNALS = 24;

type Layout = 'grid' | 'focus';

export class LiveTab {
  readonly el: HTMLElement;
  private readonly select: Dropdown;
  private readonly transport: Segmented<LiveTransport> | null;
  private readonly transports: LiveTransport[];
  private readonly startBtn: HTMLButtonElement;
  private readonly stopAllBtn: HTMLButtonElement;
  private readonly wideBtn: HTMLButtonElement;
  private readonly layoutSeg: Segmented<Layout>;
  private readonly sub: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly idle: HTMLElement;
  private readonly tiles = new Map<number, LiveTile>();
  private readonly starting = new Set<number>();
  private readonly pending = new Map<string, Signal[]>();
  private focus: number | null = null;
  private wide = false;
  /** number of open tiles (sidebar count) */
  onCount: (n: number) => void = () => undefined;

  constructor(
    private readonly c: PanelCtx,
    private readonly getPlayers: () => PanelPlayer[],
  ) {
    const head = pageHeader(t('tab.live'), t('live.subtitle', { n: 0, max: c.info.live.maxWatchPerAdmin }), () => c.close());
    this.sub = head.sub;
    this.select = new Dropdown([], '', { placeholder: t('live.pick'), width: 200, leading: 'user' });
    this.transports = allowedTransports(c.info.live.transport);
    this.transport =
      this.transports.length > 1
        ? new Segmented<LiveTransport>(
            this.transports.map((x) => ({ value: x, label: t(`live.tp.${x}` as I18nKey), tip: t(`live.transport.${x}` as I18nKey) })),
            this.transports[0]!,
          )
        : null;
    this.startBtn = btn({ label: t('players.watch'), icon: 'eye', variant: 'primary', onclick: () => void this.startSelected() });
    this.stopAllBtn = btn({ icon: 'eye-off', label: t('live.stopAll'), tip: t('live.stopAll'), variant: 'danger', onclick: () => void this.confirmStopAll() });
    this.stopAllBtn.classList.add('stopall');
    this.stopAllBtn.style.display = 'none';
    this.layoutSeg = new Segmented<Layout>(
      [
        { value: 'grid', label: '', icon: 'layout-grid', tip: t('live.unfocus') },
        { value: 'focus', label: '', icon: 'focus', tip: t('live.focus') },
      ],
      'grid',
      (v) => this.setLayout(v),
    );
    this.wideBtn = btn({ icon: 'layout-sidebar-left-collapse', variant: 'default', tip: t('live.wide'), onclick: () => this.toggleWide() });
    head.actions.append(this.select.el, this.transport?.el ?? '', this.startBtn, this.stopAllBtn, this.layoutSeg.el, this.wideBtn);
    this.idle = h(
      'div',
      { class: 'lempty' },
      emptyState({ icon: 'broadcast', title: t('live.emptyTitle'), text: t('live.idle'), action: btn({ label: t('live.goPlayers'), icon: 'users', variant: 'default', onclick: () => c.show('players') }) }),
    );
    this.grid = h('div', { class: 'lgrid', style: 'display:none' });
    this.el = h('div', { class: 'page' }, head.el, h('div', { class: 'lbody' }, this.idle, this.grid));
    this.fillSelect();
    this.sync();
  }

  get active(): boolean {
    return this.tiles.size > 0 || this.starting.size > 0;
  }

  setActive(on: boolean): void {
    if (on) this.fillSelect();
  }

  private fillSelect(): void {
    const players = [...this.getPlayers()].sort((a, b) => a.id - b.id);
    this.select.setItems(
      players.map((p) => ({ value: String(p.id), label: p.name || `#${p.id}`, sub: `#${p.id}`, avatar: p.name || `#${p.id}` })),
      this.select.value,
    );
  }

  private async startSelected(): Promise<void> {
    const id = Number(this.select.value);
    if (!id) return this.c.toast.show(t('live.pick'), 'warn');
    const p = this.getPlayers().find((x) => x.id === id);
    await this.start(id, p?.name ?? '');
  }

  /** Adds a tile for `id`, or focuses the existing one. */
  async start(id: number, name: string, transport?: LiveTransport): Promise<void> {
    const have = this.tiles.get(id);
    if (have) {
      this.setFocus(id);
      return;
    }
    if (this.starting.has(id)) return;
    const canRelay = liveSupported();
    if (!canRelay && !rtcSupported()) return this.c.toast.show(t('live.unsupported'), 'err');
    const max = this.c.info.live.maxWatchPerAdmin;
    if (this.tiles.size + this.starting.size >= max) return this.c.toast.show(t('live.limit', { max }), 'err');
    this.starting.add(id);
    this.sync();
    // a client that cannot decode WebCodecs video can only use WebRTC
    const req: LiveTransport | undefined = !canRelay ? 'webrtc' : (transport ?? this.transport?.value);
    const r = await this.c.rpc.call('liveStart', { player: id, ...(req && this.c.info.live.transport !== 'relay' ? { transport: req } : {}) });
    this.starting.delete(id);
    if (!r.ok) {
      this.sync();
      return this.c.toast.show(errText(r.error), 'err');
    }
    const d = r.data as TileAnswer;
    if (d.transport === 'relay' && !canRelay) {
      this.sync();
      await this.c.rpc.call('liveStop', { player: id });
      return this.c.toast.show(t('live.unsupported'), 'err');
    }
    const tile = new LiveTile({ c: this.c, onClose: (x) => void this.closeTile(x, true), onFocus: (x) => this.setFocus(x.playerId) }, { ...d, name: d.name || name });
    this.tiles.set(id, tile);
    this.grid.append(tile.el);
    for (const m of this.pending.get(tile.sid) ?? []) tile.onSignal(m);
    this.pending.delete(tile.sid);
    this.sync();
  }

  private tileBySid(sid: string): LiveTile | undefined {
    for (const x of this.tiles.values()) if (x.sid === sid) return x;
    return undefined;
  }

  private setFocus(id: number): void {
    this.focus = this.focus === id ? null : id;
    this.sync();
  }

  private toggleWide(): void {
    this.wide = !this.wide;
    this.c.setWide(this.wide);
    this.wideBtn.classList.toggle('on', this.wide);
    setBtnIcon(this.wideBtn, this.wide ? 'layout-sidebar-left-expand' : 'layout-sidebar-left-collapse');
    tip(this.wideBtn, this.wide ? t('live.narrow') : t('live.wide'));
  }

  /** The layout buttons: grid clears the focus, focus picks the first tile when none is focused. */
  private setLayout(v: Layout): void {
    if (v === 'grid') this.focus = null;
    else if (this.focus === null) this.focus = this.tiles.keys().next().value ?? null;
    this.sync();
  }

  private async confirmStopAll(): Promise<void> {
    const n = this.tiles.size;
    if (n === 0) return;
    if (n >= 2 && !(await this.c.confirm({ title: t('live.stopAllTitle'), text: t('live.stopAllText', { n }), confirm: t('live.stopAll'), icon: 'eye' }))) return;
    await this.stopAll(true);
  }

  /** Applies the grid shape and the per-tile focus state. */
  private sync(): void {
    const n = this.tiles.size;
    if (this.focus !== null && !this.tiles.has(this.focus)) this.focus = null;
    const L = chooseLayout(n, this.focus !== null);
    this.idle.style.display = n === 0 ? '' : 'none';
    this.grid.style.display = n === 0 ? 'none' : '';
    setDisabled(this.startBtn, this.starting.size > 0);
    this.stopAllBtn.style.display = n > 0 ? '' : 'none';
    this.sub.textContent = t('live.subtitle', { n, max: this.c.info.live.maxWatchPerAdmin });
    this.layoutSeg.set(L.kind === 'focus' ? 'focus' : 'grid');
    this.layoutSeg.setDisabled('focus', n < 2);
    const g = this.grid.style;
    if (L.kind === 'focus') {
      g.gridTemplateColumns = `repeat(${L.strip}, minmax(0, 1fr))`;
      g.gridTemplateRows = 'minmax(0, 1fr) 150px';
      this.grid.classList.remove('even');
    } else {
      // 16:9 tiles centred in the page instead of stretched cells (no tall letterboxed tiles)
      g.gridTemplateColumns = `repeat(${L.cols}, minmax(0, 1fr))`;
      g.gridTemplateRows = `repeat(${L.rows}, auto)`;
      this.grid.classList.add('even');
    }
    for (const [id, tile] of this.tiles) {
      const big = L.kind === 'focus' && id === this.focus;
      const strip = L.kind === 'focus' && !big;
      tile.setFocused(L.kind === 'focus' && id === this.focus, strip);
      tile.el.style.gridColumn = big ? '1 / -1' : '';
      tile.el.style.gridRow = big ? '1' : strip ? '2' : '';
    }
    this.onCount(n);
  }

  /** Removes a tile; `tell` also tells the server (not needed when it ended the session). */
  private async closeTile(tile: LiveTile, tell: boolean): Promise<void> {
    if (this.tiles.get(tile.playerId) !== tile) return;
    this.tiles.delete(tile.playerId);
    tile.dispose();
    tile.el.remove();
    this.pending.delete(tile.sid);
    this.sync();
    if (tell) await this.c.rpc.call('liveStop', { player: tile.playerId });
  }

  /** Stops every tile (panel closed). */
  async stopAll(tell: boolean): Promise<void> {
    await Promise.all([...this.tiles.values()].map((tile) => this.closeTile(tile, tell)));
    this.pending.clear();
    if (this.wide) this.toggleWide();
  }

  onFrame(f: LiveFrame): void {
    this.tileBySid(f.sid)?.onFrame(f);
  }

  /** `rtc` panel event: signaling from a watched player. */
  onSignal(d: { sid?: unknown; peer?: unknown; msg?: unknown }): void {
    if (typeof d.sid !== 'string') return;
    const msg = parseSignal(d.msg, 'player') ?? parseSignal(d.msg, 'watcher');
    if (!msg) return;
    const tile = this.tileBySid(d.sid);
    if (tile) return tile.onSignal(msg);
    // the offer may beat the liveStart answer: keep it for the tile that is about to be created
    if (this.starting.size === 0) return;
    const q = this.pending.get(d.sid) ?? [];
    if (q.length < MAX_PENDING_SIGNALS && this.pending.size < 8) {
      q.push(msg);
      this.pending.set(d.sid, q);
    }
  }

  /** `captured` / `failed` event: a recording started from a tile may be over. */
  onCaptureEvent(data: { rid?: unknown; player?: unknown; entry?: { player?: { id?: number } } }): void {
    const rid = typeof data.rid === 'string' ? data.rid : '';
    for (const tile of this.tiles.values()) tile.onCaptureEvent(rid);
  }

  /** `liveParams` event: another admin changed the quality of a player this one watches too. */
  onParams(d: Record<string, unknown>): void {
    const { height, fps, bitrate } = d;
    if (typeof height !== 'number' || typeof fps !== 'number' || typeof bitrate !== 'number') return;
    this.tiles.get(Number(d.player))?.applyParams({ height, fps, bitrate });
  }

  /** `liveEnded` event: `player` is the watched player's id. */
  onEnded(player: number, reason: string): void {
    const tile = this.tiles.get(player);
    if (!tile) return;
    const r = reason === 'player_dropped' || reason === 'timeout' || reason === 'resource_stop' ? reason : 'stopped';
    void this.closeTile(tile, false);
    if (r !== 'stopped') this.c.toast.show(`${tile.name}: ${t(`live.end.${r}` as I18nKey)}`, 'info');
  }
}
