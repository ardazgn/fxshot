// Gallery page: toolbar, day-grouped thumbnail grid, infinite scroll with the catalog cursor, keyboard navigation.
import { CATALOG_SOURCES } from '../../shared/catalog';
import type { PanelEntry } from '../../shared/panelops';
import { errText, getLocale, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { Dropdown, KIND_TONE, Segmented, btn, chip, clear, emptyState, field, h, icon, pageHeader, skel, tip } from './dom';
import type { StorageInfo } from '../../shared/cleanup';
import { cleanupDialog, warnLimitDialog } from './cleanup';
import { dayKey, dayLabel, filtersToQuery, formatClock, formatDateTime, formatDuration, formatSize } from './format';
import type { GalleryFilters } from './format';

type KindFilter = GalleryFilters['kind'];

interface Group {
  sec: HTMLElement;
  grid: HTMLElement;
}

export class GalleryTab {
  readonly el: HTMLElement;
  /** loaded count and whether more pages exist (sidebar "24+") */
  onCount: (n: number, more: boolean) => void = () => undefined;
  private readonly days: HTMLElement;
  private readonly note: HTMLElement;
  private readonly skeleton: HTMLElement;
  private readonly scroller: HTMLElement;
  private readonly sentinel: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly kind: Segmented<KindFilter>;
  private readonly source: Dropdown;
  private readonly starBtn: HTMLButtonElement;
  private readonly refreshBtn: HTMLButtonElement;
  private starred = false;
  private cursor: string | undefined;
  private done = false;
  private loading = false;
  private gen = 0;
  private started = false;
  private obs: IntersectionObserver | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private readonly cards = new Map<string, HTMLElement>();
  private readonly entries = new Map<string, PanelEntry>();
  private readonly sub: HTMLElement;
  private readonly warn: HTMLElement;
  private warnHidden = false;
  /** the captures take up more than `retention.warnTotalBytes` (their size), or null */
  onStorageWarn: (size: string | null) => void = () => undefined;
  private readonly groups = new Map<string, Group>();

  constructor(private readonly c: PanelCtx) {
    const changed = () => this.scheduleReload();
    const head = pageHeader(t('tab.gallery'), t('gallery.subtitle'), () => c.close());
    this.sub = head.sub;
    if (c.info.perms.manage)
      head.actions.append(
        btn({ icon: 'settings', variant: 'default', tip: t('warn.title'), onclick: () => void this.openWarnLimit() }),
        btn({ label: t('clean.open'), icon: 'trash', variant: 'default', onclick: () => this.openCleanup() }),
      );
    this.warn = h('div', { class: 'gwarn', role: 'status', style: 'display:none' });
    const sf = field({ icon: 'search', placeholder: t('gallery.search'), oninput: changed });
    this.search = sf.input;
    this.kind = new Segmented<KindFilter>(
      [
        { value: '', label: t('common.all') },
        { value: 'image', label: t('kind.image') },
        { value: 'video', label: t('kind.video') },
        { value: 'replay', label: t('kind.replay') },
      ],
      '',
      () => this.reload(),
    );
    this.source = new Dropdown(
      [{ value: '', label: t('source.all') }, ...CATALOG_SOURCES.map((s) => ({ value: s, label: t(`source.${s}` as I18nKey) }))],
      '',
      { placeholder: t('source.all'), width: 180, leading: 'file', onChange: () => this.reload() },
    );
    this.starBtn = btn({
      label: t('gallery.starred'),
      icon: 'star',
      variant: 'default',
      onclick: () => {
        this.starred = !this.starred;
        this.starBtn.classList.toggle('on', this.starred);
        this.starBtn.querySelector('svg')?.replaceWith(icon(this.starred ? 'star-filled' : 'star', 18));
        this.reload();
      },
    });
    this.refreshBtn = btn({ icon: 'refresh', variant: 'subtle', tip: t('common.refresh'), onclick: () => this.reload() });

    this.days = h('div', { class: 'gdays' });
    this.skeleton = h('div', { class: 'gskel', style: 'display:none' });
    this.note = h('div', { class: 'gnote' });
    this.sentinel = h('div', { class: 'gsent' });
    this.scroller = h('div', { class: 'gscroll', onkeydown: (e: KeyboardEvent) => this.onKey(e) }, this.days, this.skeleton, this.note, this.sentinel);
    this.el = h('div', { class: 'page' }, head.el, this.warn, h('div', { class: 'toolbar' }, sf.el, this.kind.el, this.source.el, this.starBtn, h('span', { class: 'grow' }), this.refreshBtn), this.scroller);
  }

  setActive(on: boolean): void {
    if (!on) return;
    if (!this.started) {
      this.started = true;
      this.obs = new IntersectionObserver(
        (e) => {
          if (e.some((x) => x.isIntersecting)) void this.more();
        },
        { root: this.scroller, rootMargin: '300px' },
      );
      this.obs.observe(this.sentinel);
      void this.reload();
    }
  }

  private openCleanup(): void {
    const kind = this.kind.value;
    const host = this.el.closest<HTMLElement>('.win');
    if (!host) return;
    cleanupDialog(host, this.c, { player: this.search.value.trim(), kind }, () => void this.reload());
  }

  private async openWarnLimit(): Promise<void> {
    const host = this.el.closest<HTMLElement>('.win');
    const r = await this.c.rpc.call('storage');
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    if (!host || host.querySelector('.modal')) return;
    warnLimitDialog(host, this.c, r.data as StorageInfo, () => {
      this.warnHidden = false;
      void this.checkStorage();
    });
  }

  /** How much is stored: subtitle, warning bar and the mark in the sidebar. Only for admins who may delete. */
  async checkStorage(): Promise<void> {
    if (!this.c.info.perms.manage) return;
    const r = await this.c.rpc.call('storage');
    if (!r.ok) return;
    const s = r.data as StorageInfo;
    const size = formatSize(s.bytes);
    this.sub.textContent = t('store.sub', { n: s.count, size });
    const full = s.warnBytes > 0 && s.bytes >= s.warnBytes;
    this.onStorageWarn(full ? size : null);
    this.warn.style.display = full && !this.warnHidden ? '' : 'none';
    clear(this.warn);
    if (!full) return;
    this.warn.append(
      icon('alert-triangle', 18),
      h('span', null, h('b', null, t('store.warn', { size })), s.maxBytes > 0 ? ` ${t('store.auto', { size: formatSize(s.maxBytes) })}` : ''),
      btn({ label: t('clean.open'), variant: 'default', small: true, onclick: () => this.openCleanup() }),
      btn({
        icon: 'x',
        variant: 'subtle',
        small: true,
        tip: t('store.hide'),
        onclick: () => {
          this.warnHidden = true;
          this.warn.style.display = 'none';
        },
      }),
    );
  }

  /** Shows the captures of one player. */
  showPlayer(id: number): void {
    this.search.value = String(id);
    void this.reload();
  }

  private filters(): GalleryFilters {
    const q = this.search.value.trim();
    // digits are a player id; anything else matches player name, reason or id text
    const digits = /^\d+$/.test(q);
    return { player: digits ? q : '', text: digits ? '' : q, kind: this.kind.value, source: this.source.value, flagged: this.starred ? 'only' : 'all' };
  }

  private filtersActive(): boolean {
    const f = this.filters();
    return !!(f.player || f.text || f.kind || f.source || f.flagged === 'only');
  }

  private scheduleReload(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => void this.reload(), 300);
  }

  async reload(): Promise<void> {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
    this.gen++;
    this.cursor = undefined;
    this.done = false;
    this.loading = false;
    clear(this.days);
    clear(this.note);
    this.cards.clear();
    this.entries.clear();
    this.groups.clear();
    this.emitCount();
    void this.checkStorage();
    await this.more();
  }

  private emitCount(): void {
    this.onCount(this.cards.size, !this.done);
  }

  private setLoading(on: boolean): void {
    this.skeleton.style.display = on ? '' : 'none';
    if (on) {
      const n = this.cards.size === 0 ? 8 : 4;
      clear(this.skeleton);
      for (let i = 0; i < n; i++) this.skeleton.append(skel('gsk'));
    }
  }

  private async more(): Promise<void> {
    if (this.loading || this.done) return;
    this.loading = true;
    const gen = this.gen;
    clear(this.note);
    this.setLoading(true);
    const r = await this.c.rpc.call('list', filtersToQuery(this.filters(), this.cursor));
    if (gen !== this.gen) return;
    this.loading = false;
    this.setLoading(false);
    if (!r.ok) {
      this.done = true;
      this.emitCount();
      return this.c.toast.show(errText(r.error), 'err');
    }
    const page = r.data as { items: PanelEntry[]; next?: string };
    for (const e of page.items) this.add(e, false);
    this.cursor = page.next;
    if (!page.next) {
      this.done = true;
      this.showEnd();
    } else {
      // The sentinel may still be in view (tall window, few items): the observer only fires on changes.
      setTimeout(() => {
        if (gen !== this.gen) return;
        const s = this.sentinel.getBoundingClientRect();
        const v = this.scroller.getBoundingClientRect();
        if (s.top < v.bottom + 300) void this.more();
      }, 50);
    }
    this.emitCount();
  }

  private showEnd(): void {
    clear(this.note);
    if (this.cards.size === 0) {
      this.note.append(this.filtersActive() ? emptyState({ icon: 'search', title: t('gallery.noMatch'), text: t('gallery.noMatchHelp') }) : emptyState({ icon: 'photo-off', title: t('gallery.empty'), text: t('gallery.emptyHelp') }));
    } else this.note.textContent = t('gallery.end');
  }

  private card(e: PanelEntry): HTMLElement {
    const label = t(`kind.${e.kind}` as I18nKey);
    const th = h('div', { class: 'gth' });
    if (e.thumb) th.append(h('img', { src: e.thumb, alt: '', draggable: 'false', decoding: 'async' }));
    else th.append(h('span', { class: 'ph' }, icon(e.kind === 'image' ? 'photo' : 'video', 32)));
    th.append(h('div', { class: 'tl' }, chip(label, KIND_TONE[e.kind])));
    const tr = h('div', { class: 'tr' });
    if (e.flagged) tr.append(h('span', { class: 'star', title: t('gallery.flagged') }, icon('star-filled', 16)));
    if (e.durationMs) tr.append(chip(formatDuration(e.durationMs)));
    else if (e.width && e.height) tr.append(chip(`${e.width}\u00d7${e.height}`));
    th.append(tr);
    if (e.kind !== 'image') th.append(h('span', { class: 'play' }, icon('player-play-filled', 20)));
    th.append(h('div', { class: 'cap' }, h('b', null, e.player.name || `#${e.player.id}`), h('span', null, formatClock(e.time))));
    const el = h('div', { class: 'gcard', tabindex: '0', 'data-id': e.id, onclick: () => this.c.openViewer(this.entries.get(e.id) ?? e) }, th);
    tip(el, formatDateTime(e.time));
    el.removeAttribute('aria-label');
    return el;
  }

  private group(e: PanelEntry, top: boolean): Group {
    const d = new Date(e.time);
    const bad = Number.isNaN(d.getTime());
    const key = bad ? 'unknown' : dayKey(d);
    let g = this.groups.get(key);
    if (g) return g;
    const label = bad ? '-' : dayLabel(d, new Date(), getLocale(), t('gallery.today'), t('gallery.yesterday'));
    const grid = h('div', { class: 'ggrid' });
    const sec = h('section', { class: 'gday', 'data-day': key }, h('div', { class: 'gdh' }, label), grid);
    if (top) this.days.prepend(sec);
    else this.days.append(sec);
    g = { sec, grid };
    this.groups.set(key, g);
    return g;
  }

  private groupOf(el: HTMLElement): HTMLElement | null {
    return el.closest('.gday');
  }

  /** Adds a card (at the end, or at the top for a fresh capture that matches no filter). */
  private add(e: PanelEntry, top: boolean): void {
    if (this.cards.has(e.id)) return;
    this.entries.set(e.id, e);
    const el = this.card(e);
    this.cards.set(e.id, el);
    const g = this.group(e, top);
    if (top) g.grid.prepend(el);
    else g.grid.append(el);
  }

  /** New capture from the panel: shown first when the filters are empty. */
  onCaptured(e: PanelEntry): void {
    void this.checkStorage();
    if (!this.started || this.filtersActive()) return;
    this.add(e, true);
    clear(this.note);
    this.emitCount();
  }

  /** The viewer changed or removed an entry. */
  onEntry(id: string, patch: Partial<PanelEntry> | null): void {
    if (patch === null) {
      void this.checkStorage();
      const el = this.cards.get(id);
      const day = el ? this.groupOf(el) : null;
      el?.remove();
      if (day && day.querySelector('.gcard') === null) {
        const key = day.getAttribute('data-day') ?? '';
        day.remove();
        this.groups.delete(key);
      }
      this.cards.delete(id);
      this.entries.delete(id);
      if (this.done && this.cards.size === 0) this.showEnd();
      this.emitCount();
      return;
    }
    const old = this.entries.get(id);
    if (!old) return;
    const e = { ...old, ...patch };
    this.entries.set(id, e);
    const el = this.cards.get(id);
    if (el) {
      const next = this.card(e);
      el.replaceWith(next);
      this.cards.set(id, next);
    }
  }

  /** The entry before / after `id` in display order (for the viewer's prev / next); loads more near the end. */
  neighbor(id: string, dir: -1 | 1): PanelEntry | null {
    const ids = Array.from(this.scroller.querySelectorAll<HTMLElement>('.gcard')).map((x) => x.getAttribute('data-id') ?? '');
    const i = ids.indexOf(id);
    if (i < 0) return null;
    if (dir > 0 && i >= ids.length - 3 && !this.done) void this.more();
    const next = ids[i + dir];
    return next ? (this.entries.get(next) ?? null) : null;
  }

  /** Arrow keys move the focus ring between cards, Enter / Space opens. */
  private onKey(e: KeyboardEvent): void {
    const cur = (e.target as HTMLElement | null)?.closest?.('.gcard') as HTMLElement | null;
    if (!cur) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cur.click();
      return;
    }
    const cards = Array.from(this.scroller.querySelectorAll<HTMLElement>('.gcard'));
    const i = cards.indexOf(cur);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowRight') next = cards[i + 1];
    else if (e.key === 'ArrowLeft') next = cards[i - 1];
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const r = cur.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const down = e.key === 'ArrowDown';
      let bestRow = Infinity;
      let bestDx = Infinity;
      for (const c of cards) {
        const b = c.getBoundingClientRect();
        const dy = down ? b.top - r.top : r.top - b.top;
        if (dy < r.height / 2) continue;
        const dx = Math.abs(b.left + b.width / 2 - cx);
        if (dy < bestRow - 2 || (Math.abs(dy - bestRow) <= 2 && dx < bestDx)) {
          bestRow = dy;
          bestDx = dx;
          next = c;
        }
      }
    } else return;
    e.preventDefault();
    if (next) {
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') void this.more();
  }

  dispose(): void {
    this.obs?.disconnect();
    this.obs = null;
    if (this.debounce) clearTimeout(this.debounce);
  }
}
