// Admin panel overlay (DESIGN 9.6, docs/UI.md): sidebar tabs (Players / Gallery / Live), viewer, toasts. Plain DOM;
// nothing is created until the first `open` message, so the capture engine in the same page is not affected.
import type { PanelEntry, PanelInfo, PanelResult, PanelStart } from '../../shared/panelops';
import type { LiveFrame, NuiPanelMessage } from '../../shared/protocol';
import { setLocale, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx, TabId } from './ctx';
import { Toaster, Tooltips, avatar, chip, clear, confirmDialog, dismissTopLayer, h, icon, kbd, resetLayers, tip } from './dom';
import type { IconName } from './icon-names';
import { GalleryTab } from './gallery';
import { LiveTab } from './livetab';
import type { MediaMsg } from './media';
import { SettingsTab } from './settings';
import type { SettingsInfo } from '../../shared/settings';
import { PlayersTab } from './players';
import { Rpc } from './rpc';
import type { Post } from './rpc';
import { PANEL_CSS } from './style';
import { Viewer } from './viewer';
import { hexToRgba, isHexColor } from './format';

interface Built {
  info: PanelInfo;
  rpc: Rpc;
  players: PlayersTab;
  gallery: GalleryTab;
  live: LiveTab | null;
  settings: SettingsTab | null;
  viewer: Viewer;
  tooltips: Tooltips;
  tabs: Map<TabId, { btn: HTMLElement; page: HTMLElement }>;
  current: TabId;
}

const CLOSE_MS = 120;

export class PanelApp {
  private root: HTMLElement | null = null;
  private b: Built | null = null;
  private styled = false;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly post: Post) {}

  get isOpen(): boolean {
    return this.b !== null;
  }

  /** Entry point for every `{type:'panel'}` message. */
  handle(m: NuiPanelMessage): void {
    const d = m.data as Record<string, unknown> | null;
    switch (m.ev) {
      case 'open':
        if (d && typeof d === 'object') {
          const info = d as unknown as PanelInfo;
          if (!info.start || !this.b) this.open(info);
          if (info.start) this.goTo(info.start);
        }
        break;
      case 'close':
        this.hide();
        break;
      case 'res':
        if (d && typeof d.rid === 'string') this.b?.rpc.onRes(d.rid, d.result as PanelResult);
        break;
      case 'event':
        if (d && typeof d.name === 'string') this.onEvent(d.name, d.data as Record<string, unknown>);
        break;
      case 'media':
        this.b?.viewer.onMedia(d as unknown as MediaMsg);
        break;
      case 'lframe':
        this.b?.live?.onFrame(d as unknown as LiveFrame);
        break;
      case 'rtc':
        if (d) this.b?.live?.onSignal(d);
        break;
    }
  }

  private onEvent(name: string, data: Record<string, unknown> | null): void {
    const b = this.b;
    if (!b || !data) return;
    if (name === 'captured' || name === 'failed') {
      b.players.onCaptureEvent(name, data as never);
      b.live?.onCaptureEvent(data);
      if (name === 'captured' && data.entry) b.gallery.onCaptured(data.entry as PanelEntry);
    } else if (name === 'liveParams') {
      b.live?.onParams(data);
    } else if (name === 'liveEnded') {
      b.live?.onEnded(Number(data.player), String(data.reason));
    } else if (name === 'mediaError') {
      b.viewer.onMediaError(String(data.rid));
    }
  }

  private ensureRoot(): HTMLElement {
    if (!this.root) {
      if (!this.styled) {
        document.head.append(h('style', null, PANEL_CSS));
        this.styled = true;
      }
      this.root = h('div', { id: 'fxp' });
      document.body.append(this.root);
    }
    return this.root;
  }

  /** Opened by an export (`openPanel`, `watchPlayer`): that tab, and the player there. */
  private goTo(s: PanelStart): void {
    const b = this.b;
    if (!b) return;
    this.show(s.tab);
    if (s.player === undefined) return;
    if (s.tab === 'live') void b.live?.start(s.player, `#${s.player}`);
    else if (s.tab === 'gallery') b.gallery.showPlayer(s.player);
    else void b.players.openPlayer(s.player);
  }

  /** `toasts`: the list of the panel this one replaces, so its messages stay up. */
  private open(info: PanelInfo, toasts: HTMLElement = h('div', { class: 'toasts' })): void {
    if (this.b) this.teardown();
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    setLocale(info.locale);
    const root = this.ensureRoot();
    clear(root);
    resetLayers();
    root.classList.remove('closing');
    const accent = isHexColor(info.accent) ? info.accent : '#228be6';
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-soft', hexToRgba(accent, 0.15));
    root.style.setProperty('--accent-40', hexToRgba(accent, 0.4));

    const rpc = new Rpc(this.post);
    const toast = new Toaster(toasts);
    const win = h('div', { class: 'win' });
    let built: Built;
    const ctx: PanelCtx = {
      rpc,
      toast,
      info,
      openViewer: (e) => built.viewer.open(e),
      watch: (id, name, transport) => {
        this.show('live');
        void built.live?.start(id, name, transport);
      },
      rtcSend: (sid, player, msg) => void this.post('fxshot_rtc', { sid, peer: player, msg, role: 'watcher' }),
      setWide: (on) => win.classList.toggle('wide', on),
      close: () => this.requestClose(),
      show: (id) => this.show(id),
      isOnline: (id) => built.players.getPlayers().some((p) => p.id === id),
      confirm: (o) => confirmDialog(win, o),
    };
    const players = new PlayersTab(ctx);
    const gallery = new GalleryTab(ctx);
    const viewer = new Viewer(ctx, {
      onChange: (id, patch) => gallery.onEntry(id, patch),
      neighbor: (id, dir) => gallery.neighbor(id, dir),
    });
    const liveOn = info.perms.live && info.features.live;
    const live = liveOn ? new LiveTab(ctx, () => players.getPlayers()) : null;
    const settings = info.perms.settings ? new SettingsTab(ctx, (now) => this.settingsSaved(now)) : null;

    const tabs = new Map<TabId, { btn: HTMLElement; page: HTMLElement }>();
    const counts = new Map<TabId, HTMLElement>();
    const nav = h('nav', { class: 'navs', style: 'display:flex;flex-direction:column;gap:2px' });
    const add = (id: TabId, label: I18nKey, ic: IconName, page: HTMLElement, live = false) => {
      const count = h('span', { class: `count${live ? ' live' : ''}`, style: 'display:none' });
      counts.set(id, count);
      const btn = h('button', { type: 'button', class: 'nav', onclick: () => this.show(id) }, icon(ic, 18), h('span', null, t(label)), count);
      nav.append(btn);
      tabs.set(id, { btn, page });
    };
    add('players', 'tab.players', 'users', players.el);
    add('gallery', 'tab.gallery', 'photo', gallery.el);
    if (live) add('live', 'tab.live', 'broadcast', live.el, true);
    if (settings) add('settings', 'tab.settings', 'settings', settings.el);

    const setCount = (id: TabId, text: string, live = false) => {
      const el = counts.get(id);
      if (!el) return;
      el.style.display = text ? '' : 'none';
      el.replaceChildren(...(live ? [h('i'), text] : [text]));
    };
    players.onCount = (n) => setCount('players', String(n));
    gallery.onCount = (n, more) => setCount('gallery', n ? `${n}${more ? '+' : ''}` : '');
    const warnMark = h('span', { class: 'nwarn', style: 'display:none' }, icon('alert-triangle', 16));
    counts.get('gallery')!.before(warnMark);
    gallery.onStorageWarn = (size) => {
      warnMark.style.display = size ? '' : 'none';
      if (size) tip(warnMark, t('store.navTip', { size }));
    };
    void gallery.checkStorage();
    if (live) live.onCount = (n) => setCount('live', n ? String(n) : '', true);

    const perms = info.perms;
    const permChips = [
      perms.capture && chip(t('perm.capture'), 'blue'),
      perms.live && info.features.live && chip(t('perm.live'), 'red'),
      perms.manage && chip(t('perm.manage'), 'violet'),
      perms.settings && chip(t('perm.settings'), 'teal'),
    ].filter(Boolean) as HTMLElement[];
    if (permChips.length === 0) permChips.push(chip(t('perm.view')));
    const adminName = info.admin?.name || 'Admin';
    const side = h(
      'aside',
      { class: 'side' },
      h('div', { class: 'brand' }, h('span', { class: 'logo' }, icon('camera', 15)), h('b', null, 'fxshot'), info.version && h('small', null, `v${info.version}`)),
      nav,
      h('div', { class: 'grow' }),
      h(
        'div',
        { class: 'admin' },
        avatar(adminName, 32),
        h('div', { class: 'who' }, h('div', { class: 'nm' }, h('b', null, adminName), info.admin?.id ? h('small', null, `#${info.admin.id}`) : null), h('div', { class: 'chips' }, permChips)),
      ),
      h('button', { type: 'button', class: 'esc', onclick: () => this.requestClose() }, kbd('ESC'), h('span', null, t('common.close'))),
    );

    const main = h('main', { class: 'main' }, ...[...tabs.values()].map((x) => x.page));
    win.append(side, main, viewer.el, toasts);
    root.append(win);
    const tooltips = new Tooltips(root);
    root.classList.add('open');

    built = { info, rpc, players, gallery, live, settings, viewer, tooltips, tabs, current: 'players' };
    this.b = built;
    this.show('players');
    this.keyHandler = (e) => {
      const b = this.b;
      if (!b) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (dismissTopLayer()) return;
        if (b.viewer.isOpen) b.viewer.close();
        else if (b.players.closeDrawer()) return;
        else this.requestClose();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && b.viewer.isOpen) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        e.stopPropagation();
        b.viewer.step(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', this.keyHandler, true);
  }

  private show(id: TabId): void {
    const b = this.b;
    if (!b || !b.tabs.has(id)) return;
    b.current = id;
    for (const [k, x] of b.tabs) {
      x.btn.classList.toggle('on', k === id);
      x.page.classList.toggle('on', k === id);
    }
    b.players.setActive(id === 'players');
    b.gallery.setActive(id === 'gallery');
    b.settings?.setActive(id === 'settings');
    if (id === 'live' && b.live) {
      if (b.players.getPlayers().length === 0) void b.players.refresh().then(() => b.live?.setActive(true));
      else b.live.setActive(true);
    }
  }

  /**
   * Settings were saved. The tabs are built from `info` (replay buttons, live tab, limits), so build the panel again
   * when that changed; not while somebody is being watched, then the next opening shows it.
   */
  private settingsSaved(info: PanelInfo): void {
    const b = this.b;
    if (!b) return;
    const shape = (i: PanelInfo) => JSON.stringify([i.features, i.limits, i.live]);
    if (shape(info) === shape(b.info) || b.live?.active) return void b.gallery.checkStorage();
    const data = b.settings?.current;
    const scroll = b.settings?.scroll;
    this.open(info, this.root?.querySelector<HTMLElement>('.toasts') ?? undefined);
    this.root?.querySelector('.win')?.classList.add('still');
    if (data) this.b?.settings?.use(data, scroll);
    this.show('settings');
  }

  /** Close button / ESC: tell the client (drops NUI focus), then hide. */
  private requestClose(): void {
    const b = this.b;
    const win = this.root?.querySelector<HTMLElement>('.win');
    if (b?.settings?.dirty && win) {
      void confirmDialog(win, { title: t('set.leaveTitle'), text: t('set.leaveText'), confirm: t('set.leaveYes'), tone: 'warn' }).then((yes) => yes && this.b === b && this.closeNow());
      return;
    }
    this.closeNow();
  }

  private closeNow(): void {
    void this.post('fxshot_panel', { op: 'close' });
    this.hide();
  }

  private teardown(): void {
    const b = this.b;
    this.b = null;
    if (this.keyHandler) window.removeEventListener('keydown', this.keyHandler, true);
    this.keyHandler = null;
    if (!b) return;
    b.tooltips.dispose();
    b.players.setActive(false);
    b.gallery.dispose();
    b.viewer.close();
    // the client itself ends the live views on the server (PanelBridge)
    if (b.live?.active) void b.live.stopAll(false);
    b.rpc.close();
    resetLayers();
  }

  private hide(): void {
    const root = this.root;
    this.teardown();
    if (!root || !root.classList.contains('open')) return;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.classList.add('closing');
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(
      () => {
        this.closeTimer = null;
        root.classList.remove('open', 'closing');
        clear(root);
      },
      reduced ? 0 : CLOSE_MS,
    );
  }
}
