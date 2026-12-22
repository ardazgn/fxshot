// Players page: card grid with quick actions, and the player drawer (capture settings, reason, recent captures).
import { allowedTransports } from '../../shared/livetransport';
import type { LiveTransport } from '../../shared/livetransport';
import type { PanelEntry, PanelPlayer } from '../../shared/panelops';
import { errText, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { KIND_TONE, PresetChips, Segmented, Stepper, avatar, btn, chip, clear, emptyState, field, h, icon, idChip, pageHeader, pingPill, setBtnIcon, setDisabled, skel, tip } from './dom';
import type { IconName } from './icon-names';
import { clampSeconds, filtersToQuery, formatClock, formatDuration, presetsUpTo } from './format';
import { newRid } from './rpc';

type Kind = 'image' | 'video' | 'replay';
type Quality = 'low' | 'medium' | 'high' | 'max';
const QUALITIES: Quality[] = ['low', 'medium', 'high', 'max'];
const CLIP_PRESETS = [10, 30, 60, 300];
const BEFORE_PRESETS = [10, 20, 30];
const AFTER_PRESETS = [0, 5, 10];
const RECENT = 6;

/** What the quick actions on the cards use; edited in the drawer, remembered for the session. */
interface Settings {
  imageQuality: Quality;
  clipQuality: Quality;
  clipSec: number;
  before: number;
  after: number;
  transport: LiveTransport;
  reason: string;
}

interface CardRef {
  el: HTMLElement;
  update(p: PanelPlayer, busy: Kind | 'wait' | null, selected: boolean): void;
}

const KIND_LABEL: Record<Kind, I18nKey> = { image: 'players.screenshot', video: 'players.clip', replay: 'players.replay' };
const KIND_ICON: Record<Kind, IconName> = { image: 'camera', video: 'video', replay: 'history' };

export class PlayersTab {
  readonly el: HTMLElement;
  /** total online players (sidebar count) */
  onCount: (n: number) => void = () => undefined;
  private players: PlayersList = [];
  private loaded = false;
  private readonly search: HTMLInputElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly sub: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly cards = new Map<number, CardRef>();
  /** rid -> running capture started here */
  private readonly busy = new Map<string, { player: number; kind: Kind }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private loading = false;
  private readonly s: Settings;
  /** `openPlayer` before the list arrived */
  private wanted: number | null = null;
  // drawer
  private readonly scrim: HTMLElement;
  private readonly drawer: HTMLElement;
  private dPlayer: PanelPlayer | null = null;
  private readonly dHead: HTMLElement;
  private readonly dActions: { image?: HTMLButtonElement; video?: HTMLButtonElement; replay?: HTMLButtonElement; watch?: HTMLButtonElement } = {};
  private readonly dNoReplay: HTMLElement;
  private readonly recent: HTMLElement;
  private recentGen = 0;

  constructor(private readonly c: PanelCtx) {
    const perms = c.info.perms;
    const lim = c.info.limits;
    const canCapture = perms.capture;
    const canReplay = canCapture && c.info.features.replay;
    const canLive = perms.live && c.info.features.live;
    const transports = allowedTransports(c.info.live.transport);
    const beforeP = presetsUpTo(BEFORE_PRESETS, lim.replaySeconds);
    const afterP = presetsUpTo(AFTER_PRESETS, lim.replayMaxAfter);
    this.s = {
      imageQuality: 'high',
      clipQuality: 'high',
      clipSec: clampSeconds(10, 1, lim.maxClipSeconds, 10),
      before: beforeP[beforeP.length - 1]!,
      after: 0,
      transport: transports[0] ?? 'relay',
      reason: '',
    };

    const head = pageHeader(t('tab.players'), t('players.subtitle', { n: 0 }), () => c.close());
    this.sub = head.sub;
    const sf = field({ icon: 'search', placeholder: t('players.search'), width: 280, oninput: () => this.render() });
    this.search = sf.input;
    this.refreshBtn = btn({ icon: 'refresh', variant: 'subtle', tip: t('common.refresh'), onclick: () => void this.refresh() });
    head.actions.append(sf.el, this.refreshBtn);

    this.grid = h('div', { class: 'pgrid' });
    this.renderSkeleton();
    const body = h('div', { class: 'pbody' }, this.grid);

    // ---- drawer ----
    this.dHead = h('div', { class: 'dhead' });
    const dBody = h('div', { class: 'dbody' });
    const sectionHead = (label: string, action: HTMLElement) => h('div', { class: 'fact' }, h('div', { class: 'lab grow' }, label), action);
    const mkSection = (label: string, action: HTMLElement | null, ...kids: (Node | null)[]) => h('section', { class: 'sec' }, action ? sectionHead(label, action) : h('div', { class: 'lab' }, label), ...kids);
    const qualitySeg = (get: () => Quality, set: (q: Quality) => void) =>
      new Segmented<Quality>(
        QUALITIES.map((q) => ({ value: q, label: t(`quality.${q}` as I18nKey) })),
        get(),
        set,
      );
    const stretch = (seg: Segmented<Quality>) => {
      seg.el.style.flex = '1';
      for (const b of Array.from(seg.el.children) as HTMLElement[]) b.style.flex = '1';
      return seg.el;
    };

    if (canCapture) {
      const take = (this.dActions.image = btn({ label: t('players.take'), variant: 'primary', small: true, onclick: () => this.dPlayer && void this.capture(this.dPlayer, 'image') }));
      dBody.append(mkSection(t('players.screenshot'), take, h('div', { class: 'frow' }, stretch(qualitySeg(() => this.s.imageQuality, (q) => (this.s.imageQuality = q))))));

      const stepper = new Stepper(1, lim.maxClipSeconds, this.s.clipSec, (v) => {
        this.s.clipSec = v;
        presets.mark(v);
      }, t('players.seconds', { n: '' }).trim());
      const presets = new PresetChips(
        presetsUpTo(CLIP_PRESETS, lim.maxClipSeconds),
        (v) => stepper.set(v),
        (v) => `${v}`,
      );
      presets.mark(this.s.clipSec);
      const save = (this.dActions.video = btn({ label: t('players.saveClip'), variant: 'primary', small: true, onclick: () => this.dPlayer && void this.capture(this.dPlayer, 'video') }));
      dBody.append(
        mkSection(
          t('players.clip'),
          save,
          h('div', { class: 'frow' }, h('span', { class: 'fl' }, t('players.duration')), stepper.el),
          h('div', { class: 'frow' }, h('span', { class: 'fl' }), presets.el),
          h('div', { class: 'frow' }, h('span', { class: 'fl' }, t('players.quality')), stretch(qualitySeg(() => this.s.clipQuality, (q) => (this.s.clipQuality = q)))),
        ),
      );
    }

    this.dNoReplay = h('p', { class: 'hint', style: 'display:none' }, t('players.noReplay'));
    if (canReplay) {
      const before = new PresetChips(beforeP, (v) => {
        this.s.before = v;
        before.mark(v);
      }, (v) => t('players.seconds', { n: v }));
      before.mark(this.s.before);
      const after = new PresetChips(afterP, (v) => {
        this.s.after = v;
        after.mark(v);
      }, (v) => t('players.seconds', { n: v }));
      after.mark(this.s.after);
      const send = (this.dActions.replay = btn({ label: t('players.sendReplay'), variant: 'primary', small: true, onclick: () => this.dPlayer && void this.capture(this.dPlayer, 'replay') }));
      dBody.append(
        mkSection(
          t('players.replay'),
          send,
          h('div', { class: 'frow' }, h('span', { class: 'fl' }, t('players.before')), before.el),
          lim.replayMaxAfter > 0 ? h('div', { class: 'frow' }, h('span', { class: 'fl' }, t('players.after')), after.el) : null,
          this.dNoReplay,
        ),
      );
    }

    if (canLive) {
      const go = (this.dActions.watch = btn({ label: t('players.watch'), variant: 'primary', small: true, onclick: () => this.dPlayer && this.watch(this.dPlayer) }));
      const seg = new Segmented<LiveTransport>(
        transports.map((x) => ({ value: x, label: t(`live.tp.${x}` as I18nKey), tip: t(`live.transport.${x}` as I18nKey) })),
        this.s.transport,
        (v) => (this.s.transport = v),
      );
      dBody.append(mkSection(t('players.watchLive'), go, transports.length > 1 ? h('div', { class: 'frow' }, h('span', { class: 'fl' }, t('live.transport')), seg.el) : null));
    }

    if (canCapture) {
      const ta = h('textarea', { class: 'ta', rows: '3', maxlength: '200', placeholder: t('players.reason'), spellcheck: 'false' });
      const counter = h('span', { class: 'count-ta' }, '0/200');
      ta.addEventListener('input', () => {
        this.s.reason = ta.value;
        counter.textContent = `${Array.from(ta.value).length}/200`;
      });
      dBody.append(mkSection(t('players.reasonLabel'), null, ta, counter));
    }

    this.recent = h('div', { class: 'thumbs' });
    dBody.append(mkSection(t('players.recent'), null, this.recent));

    this.drawer = h('aside', { class: 'drawer', 'aria-label': t('players.details') }, this.dHead, dBody);
    this.scrim = h('div', { class: 'dscrim', onclick: () => this.closeDrawer() });
    this.el = h('div', { class: 'page' }, head.el, body, this.scrim, this.drawer);
  }

  /** Called when the tab becomes visible / hidden. */
  setActive(on: boolean): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (on) {
      void this.refresh();
      this.timer = setInterval(() => void this.refresh(), 5000);
    } else this.closeDrawer();
  }

  async refresh(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.refreshBtn.classList.add('spin');
    const r = await this.c.rpc.call('players');
    this.loading = false;
    this.refreshBtn.classList.remove('spin');
    if (!r.ok) {
      this.loaded = true;
      this.render();
      return this.c.toast.show(errText(r.error), 'err');
    }
    this.players = (r.data as { players: PanelPlayer[] }).players ?? [];
    this.loaded = true;
    this.onCount(this.players.length);
    this.sub.textContent = t('players.subtitle', { n: this.players.length });
    if (this.dPlayer) {
      const now = this.players.find((p) => p.id === this.dPlayer!.id);
      if (now) this.paintDrawer(now);
      else this.closeDrawer();
    }
    this.render();
    this.openWanted();
    this.wanted = null;
  }

  /** Opens the drawer of a player as soon as the list has them. */
  async openPlayer(id: number): Promise<void> {
    this.wanted = id;
    this.openWanted();
    if (this.wanted !== null) await this.refresh();
  }

  private openWanted(): void {
    const p = this.players.find((x) => x.id === this.wanted);
    if (!p) return;
    this.wanted = null;
    this.openDrawer(p);
  }

  getPlayers(): PanelPlayer[] {
    return this.players;
  }

  private renderSkeleton(): void {
    clear(this.grid);
    for (let i = 0; i < 8; i++) this.grid.append(skel('pskel'));
  }

  private busyOf(id: number): Kind | 'wait' | null {
    for (const b of this.busy.values()) if (b.player === id) return b.kind;
    return null;
  }

  private render(): void {
    if (!this.loaded) return;
    const q = this.search.value.trim().toLowerCase();
    const list = this.players.filter((p) => q === '' || String(p.id) === q || p.name.toLowerCase().includes(q)).sort((a, b) => a.id - b.id);
    for (const sk of Array.from(this.grid.querySelectorAll('.pskel, .empty'))) sk.remove();
    if (list.length === 0) {
      for (const [, cr] of this.cards) cr.el.remove();
      this.cards.clear();
      this.grid.append(h('div', { style: 'grid-column:1/-1' }, emptyState({ icon: 'users', title: t('players.empty') })));
      return;
    }
    const keep = new Set(list.map((p) => p.id));
    for (const [id, cr] of this.cards) {
      if (!keep.has(id)) {
        cr.el.remove();
        this.cards.delete(id);
      }
    }
    list.forEach((p, i) => {
      let cr = this.cards.get(p.id);
      if (!cr) {
        cr = this.buildCard(p);
        this.cards.set(p.id, cr);
      }
      cr.update(p, this.busyOf(p.id), this.dPlayer?.id === p.id);
      if (this.grid.children[i] !== cr.el) this.grid.insertBefore(cr.el, this.grid.children[i] ?? null);
    });
  }

  // ---- card ----

  private buildCard(first: PanelPlayer): CardRef {
    const perms = this.c.info.perms;
    const feats = this.c.info.features;
    let cur = first;
    const nameEl = h('div', { class: 'pname' });
    const avWrap = h('span');
    const pingWrap = h('span');
    const chipsEl = h('div', { class: 'pchips' });
    const act = h('div', { class: 'pact' });
    const buttons: Partial<Record<Kind | 'watch', HTMLButtonElement>> = {};
    const mk = (key: Kind | 'watch', ic: IconName, label: string, run: () => void, variant: 'default' | 'soft' = 'default') => {
      const b = btn({ icon: ic, variant, tip: label, onclick: (e) => (e.stopPropagation(), run()) });
      b.addEventListener('keydown', (e) => e.stopPropagation());
      buttons[key] = b;
      act.append(b);
    };
    if (perms.capture) {
      mk('image', 'camera', t('players.screenshot'), () => void this.capture(cur, 'image'));
      mk('video', 'video', t('players.clip'), () => void this.capture(cur, 'video'));
      if (feats.replay) mk('replay', 'history', t('players.replay'), () => void this.capture(cur, 'replay'));
    }
    if (perms.live && feats.live) mk('watch', 'eye', t('players.watch'), () => this.watch(cur), 'soft');

    const el = h(
      'div',
      { class: 'pcard', tabindex: '0', onclick: () => this.openDrawer(cur) },
      h('div', { class: 'ptop' }, avWrap, h('div', { class: 'pinfo' }, nameEl, h('span', { class: 'chip idc' }, `#${first.id}`)), pingWrap),
      chipsEl,
      act.children.length ? act : null,
    );
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target === el) this.openDrawer(cur);
    });
    let sig = '';
    let pingSig = '';
    let nameSig = '';
    return {
      el,
      update: (p, busy, selected) => {
        cur = p;
        el.classList.toggle('cur', selected);
        if (nameSig !== p.name) {
          nameSig = p.name;
          nameEl.textContent = p.name || `#${p.id}`;
          nameEl.setAttribute('title', p.name);
          avWrap.replaceChildren(avatar(p.name || `#${p.id}`, 40));
        }
        const ps = String(p.ping);
        if (pingSig !== ps) {
          pingSig = ps;
          pingWrap.replaceChildren(pingPill(p.ping));
        }
        const cs = `${p.replay}|${p.watched}`;
        if (sig !== cs) {
          sig = cs;
          clear(chipsEl);
          if (p.replay && feats.replay) chipsEl.append(chip(t('players.replayOn'), 'teal'));
          if (p.watched) chipsEl.append(h('span', { class: 'chip red' }, h('i', { class: 'dot' }), t('players.watched')));
          chipsEl.style.display = chipsEl.children.length ? '' : 'none';
        }
        for (const k of ['image', 'video', 'replay'] as Kind[]) {
          const b = buttons[k];
          if (!b) continue;
          const noReplay = k === 'replay' && !p.replay;
          const isBusy = busy !== null;
          setDisabled(b, isBusy || noReplay);
          b.classList.toggle('spin', busy === k);
          setBtnIcon(b, busy === k ? 'loader-2' : KIND_ICON[k]);
          tip(b, isBusy ? t('players.working') : noReplay ? t('players.noReplay') : t(KIND_LABEL[k]));
        }
      },
    };
  }

  // ---- drawer ----

  private openDrawer(p: PanelPlayer): void {
    this.dPlayer = p;
    this.paintDrawer(p);
    this.drawer.classList.add('on');
    this.scrim.classList.add('on');
    for (const [id, cr] of this.cards) cr.el.classList.toggle('cur', id === p.id);
    void this.loadRecent(p);
  }

  /** Closes the drawer; false when it was not open (so ESC can go on to close the panel). */
  closeDrawer(): boolean {
    if (!this.dPlayer) return false;
    this.dPlayer = null;
    this.recentGen++;
    this.drawer.classList.remove('on');
    this.scrim.classList.remove('on');
    for (const [, cr] of this.cards) cr.el.classList.remove('cur');
    return true;
  }

  private paintDrawer(p: PanelPlayer): void {
    this.dPlayer = p;
    const name = p.name || `#${p.id}`;
    clear(this.dHead);
    this.dHead.append(
      avatar(name, 40),
      h('div', { class: 'pinfo' }, h('div', { class: 'pname', style: 'font-size:15px;font-weight:600' }, name), h('div', { class: 'meta' }, idChip(p.id), pingPill(p.ping))),
      btn({ icon: 'x', variant: 'subtle', tip: t('common.close'), onclick: () => this.closeDrawer() }),
    );
    const busy = this.busyOf(p.id) !== null;
    for (const k of ['image', 'video', 'replay'] as const) {
      const b = this.dActions[k];
      if (b) setDisabled(b, busy || (k === 'replay' && !p.replay));
      const why = busy ? t('players.working') : k === 'replay' && !p.replay ? t('players.noReplay') : '';
      if (b && why) tip(b, why);
      else if (b) {
        b.removeAttribute('data-tip');
        b.removeAttribute('aria-label');
      }
    }
    this.dNoReplay.style.display = this.dActions.replay && !p.replay ? '' : 'none';
  }

  private async loadRecent(p: PanelPlayer): Promise<void> {
    const gen = ++this.recentGen;
    clear(this.recent);
    for (let i = 0; i < RECENT; i++) this.recent.append(skel('tskel'));
    const r = await this.c.rpc.call('list', filtersToQuery({ player: String(p.id), text: '', kind: '', source: '', flagged: 'all' }));
    if (gen !== this.recentGen) return;
    clear(this.recent);
    const items = r.ok ? ((r.data as { items?: PanelEntry[] }).items ?? []).filter((e) => e.player.id === p.id).slice(0, RECENT) : [];
    if (items.length === 0) {
      this.recent.append(h('p', { class: 'hint', style: 'grid-column:1/-1' }, r.ok ? t('players.recentEmpty') : errText(r.error)));
      return;
    }
    for (const e of items) {
      this.recent.append(
        h(
          'button',
          { type: 'button', class: 'thumb', onclick: () => this.c.openViewer(e) },
          e.thumb ? h('img', { src: e.thumb, alt: '', draggable: 'false' }) : h('span', { class: 'ph' }, icon(e.kind === 'image' ? 'photo' : 'video', 22)),
          chip(t(`kind.${e.kind}` as I18nKey), KIND_TONE[e.kind]),
          h('span', { class: 'tm' }, e.durationMs ? formatDuration(e.durationMs) : formatClock(e.time)),
        ),
      );
    }
  }

  // ---- actions ----

  private watch(p: PanelPlayer): void {
    this.c.watch(p.id, p.name, this.s.transport);
  }

  private async capture(p: PanelPlayer, kind: Kind): Promise<void> {
    const lim = this.c.info.limits;
    const options: Record<string, unknown> = {};
    if (kind === 'image') options.quality = this.s.imageQuality;
    if (kind === 'video') {
      options.quality = this.s.clipQuality;
      options.duration = clampSeconds(this.s.clipSec, 1, lim.maxClipSeconds, 10);
    }
    if (kind === 'replay') {
      options.before = clampSeconds(this.s.before, 1, lim.replaySeconds, 30);
      options.after = clampSeconds(this.s.after, 0, lim.replayMaxAfter, 0);
    }
    const rid = newRid();
    this.busy.set(rid, { player: p.id, kind });
    this.render();
    if (this.dPlayer?.id === p.id) this.paintDrawer(this.dPlayer);
    const reason = this.s.reason.trim();
    const r = await this.c.rpc.call('capture', { player: p.id, kind, options, ...(reason ? { reason } : {}) }, rid);
    if (!r.ok) {
      this.busy.delete(rid);
      this.render();
      if (this.dPlayer?.id === p.id) this.paintDrawer(this.dPlayer);
      return this.c.toast.show(errText(r.error), 'err');
    }
    this.c.toast.show(t('toast.requested', { kind: t(`kind.${kind}` as I18nKey), name: p.name }), 'info');
  }

  /** `captured` / `failed` event of a capture started here. Returns true when it belonged to this tab. */
  onCaptureEvent(name: 'captured' | 'failed', data: { rid?: string; entry?: PanelEntry; player?: number; kind?: string; error?: string }): boolean {
    const rid = data.rid ?? '';
    const known = this.busy.delete(rid);
    this.render();
    if (this.dPlayer) {
      this.paintDrawer(this.dPlayer);
      if (name === 'captured' && data.entry?.player.id === this.dPlayer.id) void this.loadRecent(this.dPlayer);
    }
    if (name === 'captured' && data.entry) {
      const e = data.entry;
      this.c.toast.notify({
        title: t('toast.savedTitle', { kind: t(`kind.${e.kind}` as I18nKey) }),
        desc: e.player.name,
        kind: 'ok',
        action: { label: t('common.open'), run: () => this.c.openViewer(e) },
      });
    } else {
      const kind = (data.kind ?? 'image') as Kind;
      this.c.toast.notify({
        title: t('toast.failedTitle', { kind: t(`kind.${kind}` as I18nKey) }),
        desc: `#${data.player ?? '?'}: ${errText(data.error ?? 'capture_failed')}`,
        kind: 'err',
      });
    }
    return known;
  }
}

type PlayersList = PanelPlayer[];
