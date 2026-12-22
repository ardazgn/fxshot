// DOM helpers for the panel (no framework): element factory, icons, tooltip, toasts, confirm dialog, dropdown,
// segmented control, stepper, skeletons, avatar, chips. Everything created here lives under `#fxp`.
import { t } from '../i18n';
import { avatarColor, clampInt, hexToRgba, initials, pingTone } from './format';
import type { IconName } from './icon-names';
import { ICONS } from './icons.gen';

type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected' || k === 'title' || k === 'src' || k === 'placeholder' || k === 'type') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}

export function append(el: Element, kids: (Child | Child[])[]): void {
  for (const k of kids) {
    if (Array.isArray(k)) append(el, k);
    else if (k === null || k === undefined || k === false) continue;
    else el.append(typeof k === 'string' || typeof k === 'number' ? document.createTextNode(String(k)) : k);
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Copies text; the Clipboard API first, a hidden textarea + execCommand as the fallback. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea */
  }
  const ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0;opacity:0' });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

// ---- icons ---------------------------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Inline Tabler icon (`currentColor`, stroke 1.75); `-filled` names use the filled set. */
export function icon(name: IconName, size = 18): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('class', 'ico');
  el.setAttribute('aria-hidden', 'true');
  if (name.endsWith('-filled')) {
    el.setAttribute('fill', 'currentColor');
  } else {
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '1.75');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('stroke-linejoin', 'round');
  }
  el.innerHTML = ICONS[name] ?? '';
  return el;
}

// ---- layers (ESC closes the topmost: dropdown / dialog, then viewer, then the panel) ----------------------

const layers: (() => void)[] = [];

/** Registers something ESC should close first; returns the unregister function. */
export function pushLayer(close: () => void): () => void {
  layers.push(close);
  return () => {
    const i = layers.lastIndexOf(close);
    if (i >= 0) layers.splice(i, 1);
  };
}

/** Closes the topmost layer; false when there is none. */
export function dismissTopLayer(): boolean {
  const top = layers.pop();
  if (!top) return false;
  top();
  return true;
}

export function resetLayers(): void {
  layers.length = 0;
}

// ---- tooltip ---------------------------------------------------------------------------------------------

/** Gives an element a tooltip (shown by `Tooltips` after 300 ms) and the same accessible name. */
export function tip<T extends HTMLElement>(el: T, text: string): T {
  el.setAttribute('data-tip', text);
  el.setAttribute('aria-label', text);
  return el;
}

export class Tooltips {
  private readonly box = h('div', { class: 'tip', role: 'tooltip' });
  private cur: Element | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private readonly onOver = (e: Event) => {
    const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
    if (el === this.cur) return;
    this.hide();
    this.cur = el;
    if (el) this.timer = setTimeout(() => this.show(el), 300);
  };
  private readonly onHide = () => this.hide();

  constructor(private readonly root: HTMLElement) {
    root.append(this.box);
    root.addEventListener('mouseover', this.onOver);
    root.addEventListener('mouseleave', this.onHide);
    root.addEventListener('pointerdown', this.onHide, true);
    root.addEventListener('wheel', this.onHide, { passive: true });
    root.addEventListener('keydown', this.onHide, true);
  }

  private show(el: Element): void {
    const text = el.getAttribute('data-tip');
    if (!text || !el.isConnected) return;
    this.box.textContent = text;
    this.box.classList.add('on');
    const r = el.getBoundingClientRect();
    const b = this.box.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - b.width / 2), window.innerWidth - b.width - 8);
    let top = r.top - b.height - 8;
    if (top < 8) top = r.bottom + 8;
    this.box.style.left = `${Math.round(left)}px`;
    this.box.style.top = `${Math.round(top)}px`;
    // the anchor can be replaced by a re-render while the tip is up
    this.watch = setInterval(() => {
      if (!el.isConnected) this.hide();
    }, 400);
  }

  hide(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.watch) clearInterval(this.watch);
    this.timer = null;
    this.watch = null;
    this.cur = null;
    this.box.classList.remove('on');
  }

  dispose(): void {
    this.hide();
    this.root.removeEventListener('mouseover', this.onOver);
    this.root.removeEventListener('mouseleave', this.onHide);
    this.root.removeEventListener('pointerdown', this.onHide, true);
    this.root.removeEventListener('wheel', this.onHide);
    this.root.removeEventListener('keydown', this.onHide, true);
    this.box.remove();
  }
}

// ---- buttons ---------------------------------------------------------------------------------------------

export type BtnVariant = 'primary' | 'default' | 'subtle' | 'danger' | 'soft';

export interface BtnOpts {
  label?: string;
  icon?: IconName;
  variant?: BtnVariant;
  /** tooltip (icon-only buttons should always have one) */
  tip?: string;
  small?: boolean;
  disabled?: boolean;
  onclick?: (e: MouseEvent) => void;
}

/**
 * Button. A "disabled" button keeps receiving mouse events (so its tooltip can explain why): it carries
 * `.dis` + aria-disabled and swallows clicks instead of using the disabled attribute.
 */
export function btn(o: BtnOpts): HTMLButtonElement {
  const el = h('button', { type: 'button', class: `btn ${o.variant ?? 'default'}${o.label ? '' : ' icon'}${o.small ? ' sm' : ''}` });
  if (o.icon) el.append(icon(o.icon, o.small ? 16 : 18));
  if (o.label) el.append(h('span', null, o.label));
  if (o.tip) tip(el, o.tip);
  el.addEventListener('click', (e) => {
    if (el.classList.contains('dis')) return e.preventDefault();
    o.onclick?.(e);
  });
  if (o.disabled) setDisabled(el, true);
  return el;
}

export function setDisabled(el: HTMLElement, on: boolean): void {
  el.classList.toggle('dis', on);
  if (on) el.setAttribute('aria-disabled', 'true');
  else el.removeAttribute('aria-disabled');
}

/** Swaps the icon of an icon button / the label of a text button. */
export function setBtnIcon(el: HTMLElement, name: IconName, size = 18): void {
  el.querySelector('svg')?.replaceWith(icon(name, size));
}

// ---- fields ----------------------------------------------------------------------------------------------

export interface SearchField {
  el: HTMLElement;
  input: HTMLInputElement;
}

/** Text input with a leading icon slot. */
export function field(o: { icon?: IconName; placeholder: string; width?: number; oninput?: () => void; maxlength?: number }): SearchField {
  const input = h('input', { type: 'text', placeholder: o.placeholder, spellcheck: 'false', autocomplete: 'off', maxlength: o.maxlength ? String(o.maxlength) : undefined });
  if (o.oninput) input.addEventListener('input', o.oninput);
  const el = h('label', { class: `field${o.icon ? ' lead' : ''}`, style: o.width ? `width:${o.width}px` : '' }, o.icon && icon(o.icon, 16), input);
  return { el, input };
}

/** Number input with - / + buttons; the value is always clamped to [min, max]. */
export class Stepper {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly minus: HTMLButtonElement;
  private readonly plus: HTMLButtonElement;

  constructor(
    private min: number,
    private max: number,
    value: number,
    private readonly onChange: (v: number) => void,
    unit = '',
  ) {
    this.input = h('input', { type: 'text', inputmode: 'numeric', value: String(value), 'aria-label': unit });
    this.minus = btn({ icon: 'minus', variant: 'subtle', small: true, onclick: () => this.set(this.value - 1) });
    this.plus = btn({ icon: 'plus', variant: 'subtle', small: true, onclick: () => this.set(this.value + 1) });
    this.input.addEventListener('change', () => this.set(this.value));
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') this.set(this.value + 1);
      else if (e.key === 'ArrowDown') this.set(this.value - 1);
      else return;
      e.preventDefault();
    });
    this.el = h('div', { class: 'stepper' }, this.minus, this.input, this.plus, unit && h('span', { class: 'unit' }, unit));
    this.refresh();
  }

  get value(): number {
    return clampInt(this.input.value, this.min, this.max, this.min);
  }

  set(v: number): void {
    const n = clampInt(v, this.min, this.max, this.min);
    this.input.value = String(n);
    this.refresh();
    this.onChange(n);
  }

  setRange(min: number, max: number): void {
    this.min = min;
    this.max = max;
    this.set(this.value);
  }

  private refresh(): void {
    setDisabled(this.minus, this.value <= this.min);
    setDisabled(this.plus, this.value >= this.max);
  }
}

/** Row of small number chips (10 / 30 / 60 ...); the one equal to the current value is highlighted. */
export class PresetChips {
  readonly el = h('div', { class: 'presets' });
  private btns: { v: number; el: HTMLButtonElement }[] = [];

  constructor(
    presets: number[],
    private readonly onPick: (v: number) => void,
    private readonly label: (v: number) => string = String,
  ) {
    this.setPresets(presets);
  }

  setPresets(presets: number[]): void {
    clear(this.el);
    this.btns = presets.map((v) => {
      const el = h('button', { type: 'button', class: 'pchip', onclick: () => this.onPick(v) }, this.label(v));
      this.el.append(el);
      return { v, el };
    });
  }

  mark(value: number): void {
    for (const b of this.btns) b.el.classList.toggle('on', b.v === value);
  }
}

// ---- segmented control -----------------------------------------------------------------------------------

export interface SegItem<T extends string> {
  value: T;
  label: string;
  tip?: string;
  icon?: IconName;
}

export class Segmented<T extends string> {
  readonly el: HTMLElement;
  private readonly btns = new Map<T, HTMLButtonElement>();
  private cur: T;

  constructor(
    items: SegItem<T>[],
    value: T,
    private readonly onChange?: (v: T) => void,
    opts: { dark?: boolean } = {},
  ) {
    this.cur = value;
    this.el = h('div', { class: `seg${opts.dark ? ' dark' : ''}`, role: 'group' });
    for (const it of items) {
      const b = h('button', { type: 'button', class: 'segb' }, it.icon && icon(it.icon, 16), it.label ? h('span', null, it.label) : null);
      if (it.tip) tip(b, it.tip);
      b.addEventListener('click', () => {
        if (b.classList.contains('dis') || this.cur === it.value) return;
        this.set(it.value);
        this.onChange?.(it.value);
      });
      this.btns.set(it.value, b);
      this.el.append(b);
    }
    this.mark();
  }

  get value(): T {
    return this.cur;
  }

  set(v: T): void {
    this.cur = v;
    this.mark();
  }

  setDisabled(v: T, on: boolean): void {
    const b = this.btns.get(v);
    if (b) setDisabled(b, on);
  }

  private mark(): void {
    for (const [v, b] of this.btns) b.classList.toggle('on', v === this.cur);
  }
}

// ---- dropdown (replaces <select>) ----------------------------------------------------------------------

export interface DropItem {
  value: string;
  label: string;
  /** avatar drawn from this name */
  avatar?: string;
  sub?: string;
}

export class Dropdown {
  readonly el: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private items: DropItem[] = [];
  private cur = '';
  private active = -1;
  private unlayer: (() => void) | null = null;
  private readonly onDoc = (e: Event) => {
    if (!this.el.contains(e.target as Node)) this.close();
  };

  constructor(
    items: DropItem[],
    value: string,
    private readonly o: { placeholder: string; width?: number; leading?: IconName; onChange?: (v: string) => void; up?: boolean },
  ) {
    this.trigger = h('button', { type: 'button', class: 'sel', 'aria-haspopup': 'listbox' });
    this.menu = h('div', { class: 'menu', role: 'listbox' });
    this.el = h('div', { class: 'dd', style: o.width ? `width:${o.width}px` : '' }, this.trigger, this.menu);
    this.trigger.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    this.trigger.addEventListener('keydown', (e) => this.onKey(e));
    this.setItems(items, value);
  }

  get isOpen(): boolean {
    return this.el.classList.contains('open');
  }

  get value(): string {
    return this.cur;
  }

  setItems(items: DropItem[], value = this.cur): void {
    this.items = items;
    this.cur = items.some((i) => i.value === value) ? value : '';
    this.paintTrigger();
    if (this.isOpen) this.paintMenu();
  }

  set(value: string): void {
    this.cur = this.items.some((i) => i.value === value) ? value : '';
    this.paintTrigger();
  }

  private paintTrigger(): void {
    const it = this.items.find((i) => i.value === this.cur);
    clear(this.trigger);
    if (it?.avatar !== undefined) this.trigger.append(avatar(it.avatar, 20));
    else if (this.o.leading) this.trigger.append(icon(this.o.leading, 16));
    this.trigger.append(h('span', { class: `lab${it ? '' : ' ph'}` }, it ? it.label : this.o.placeholder), icon('chevron-down', 16));
  }

  private paintMenu(): void {
    clear(this.menu);
    this.items.forEach((it, i) => {
      const row = h(
        'div',
        { class: `opt${it.value === this.cur ? ' chosen' : ''}${i === this.active ? ' act' : ''}`, role: 'option', onclick: () => this.pick(it.value) },
        it.avatar !== undefined && avatar(it.avatar, 20),
        h('span', { class: 'lab' }, it.label),
        it.sub && h('span', { class: 'sub' }, it.sub),
        it.value === this.cur && icon('check', 16),
      );
      row.addEventListener('mousemove', () => {
        if (this.active === i) return;
        this.active = i;
        this.menu.querySelector('.act')?.classList.remove('act');
        row.classList.add('act');
      });
      this.menu.append(row);
    });
  }

  private pick(v: string): void {
    this.close();
    if (v === this.cur) return;
    this.cur = v;
    this.paintTrigger();
    this.o.onChange?.(v);
  }

  open(): void {
    if (this.isOpen || this.items.length === 0) return;
    this.active = Math.max(0, this.items.findIndex((i) => i.value === this.cur));
    this.paintMenu();
    // open upwards when there is no room below inside the panel window
    const win = this.el.closest('.win')?.getBoundingClientRect();
    const r = this.el.getBoundingClientRect();
    const need = Math.min(this.items.length * 34 + 10, 280);
    this.el.classList.toggle('up', !!this.o.up || (!!win && r.bottom + need > win.bottom - 8 && r.top - need > win.top));
    this.el.classList.add('open');
    this.unlayer = pushLayer(() => this.close(true));
    document.addEventListener('pointerdown', this.onDoc, true);
    this.menu.querySelector('.act')?.scrollIntoView({ block: 'nearest' });
  }

  close(fromLayer = false): void {
    if (!this.isOpen) return;
    this.el.classList.remove('open');
    document.removeEventListener('pointerdown', this.onDoc, true);
    if (!fromLayer) this.unlayer?.();
    this.unlayer = null;
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.isOpen) return this.open();
      const n = this.items.length;
      this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      this.menu.querySelector('.act')?.classList.remove('act');
      const row = this.menu.children[this.active] as HTMLElement | undefined;
      row?.classList.add('act');
      row?.scrollIntoView({ block: 'nearest' });
    } else if ((e.key === 'Enter' || e.key === ' ') && this.isOpen) {
      e.preventDefault();
      const it = this.items[this.active];
      if (it) this.pick(it.value);
    }
  }
}

// ---- avatar, chips, ping, skeleton, empty state ------------------------------------------------------------

export function avatar(name: string, size = 32): HTMLElement {
  const c = avatarColor(name);
  return h('span', { class: 'av', style: `--s:${size}px;background:${hexToRgba(c, 0.25)};color:${c}` }, initials(name));
}

export type ChipTone = 'blue' | 'violet' | 'teal' | 'red' | 'green' | 'yellow' | 'neutral';

export function chip(text: string, tone: ChipTone = 'neutral', ic?: IconName): HTMLElement {
  return h('span', { class: `chip ${tone}` }, ic && icon(ic, 12), text);
}

export const KIND_TONE: Record<'image' | 'video' | 'replay', ChipTone> = { image: 'blue', video: 'violet', replay: 'teal' };

export function idChip(id: number | string): HTMLElement {
  return h('span', { class: 'chip idc' }, `#${id}`);
}

export function pingPill(ping: number): HTMLElement {
  const tone = pingTone(ping);
  return h('span', { class: `ping ${tone}` }, h('i'), ping < 0 ? '-' : `${ping}`, tone !== 'none' && h('small', null, 'ms'));
}

export function kbd(text: string): HTMLElement {
  return h('kbd', { class: 'kbd' }, text);
}

export function skel(cls: string, style = ''): HTMLElement {
  return h('div', { class: `skel ${cls}`, style });
}

export function emptyState(o: { icon: IconName; title: string; text?: string; action?: HTMLElement }): HTMLElement {
  return h('div', { class: 'empty' }, icon(o.icon, 40), h('b', null, o.title), o.text && h('p', null, o.text), o.action);
}

/** Section label ("SEBEP") + content. */
export function section(label: string, ...kids: (Node | null | false)[]): HTMLElement {
  return h('section', { class: 'sec' }, h('div', { class: 'lab' }, label), ...kids);
}

/** Page header: title + one-line subtitle on the left, actions and the close button on the right. */
export function pageHeader(title: string, subtitle: string, onClose: () => void): { el: HTMLElement; sub: HTMLElement; actions: HTMLElement } {
  const sub = h('p', { class: 'sub' }, subtitle);
  const actions = h('div', { class: 'acts' });
  const el = h('header', { class: 'phead' }, h('div', { class: 'ptitle' }, h('h1', null, title), sub), actions, btn({ icon: 'x', variant: 'subtle', tip: t('common.close'), onclick: onClose }));
  return { el, sub, actions };
}

// ---- toasts ------------------------------------------------------------------------------------------------

export type ToastKind = 'info' | 'ok' | 'err' | 'warn';

const TOAST_ICON: Record<ToastKind, IconName> = { info: 'info-circle', ok: 'circle-check', err: 'circle-x', warn: 'alert-triangle' };

export interface ToastOpts {
  title: string;
  desc?: string;
  kind?: ToastKind;
  /** makes the whole toast clickable; `label` is shown as the action ("Open") */
  action?: { label: string; run: () => void };
  ms?: number;
}

export class Toaster {
  constructor(private readonly host: HTMLElement) {}

  notify(o: ToastOpts): void {
    const kind = o.kind ?? 'info';
    const ms = o.ms ?? 4500;
    const bar = h('i', { class: 'tbar', style: `animation-duration:${ms}ms` });
    const el = h(
      'div',
      { class: `toast ${kind}${o.action ? ' click' : ''}`, role: 'status' },
      h('span', { class: 'ti' }, icon(TOAST_ICON[kind], 16)),
      h('div', { class: 'tx' }, h('b', null, o.title), o.desc && h('span', null, o.desc), o.action && h('em', null, o.action.label)),
      bar,
    );
    let gone = false;
    const dismiss = () => {
      if (gone) return;
      gone = true;
      el.classList.add('out');
      setTimeout(() => el.remove(), 140);
    };
    if (o.action) {
      const run = o.action.run;
      el.addEventListener('click', () => {
        dismiss();
        run();
      });
    }
    bar.addEventListener('animationend', dismiss);
    // safety net when animations are off or the page is hidden
    setTimeout(dismiss, ms + 1500);
    this.host.append(el);
    while (this.host.children.length > 5) this.host.firstElementChild?.remove();
  }

  /** One-line toast; `onClick` adds an "Open" action. */
  show(text: string, kind: ToastKind = 'info', onClick?: () => void, ms = 4500): void {
    this.notify({ title: text, kind, ms, ...(onClick ? { action: { label: t('common.open'), run: onClick } } : {}) });
  }
}

// ---- confirm dialog ----------------------------------------------------------------------------------------

export interface ConfirmOpts {
  title: string;
  text: string;
  confirm: string;
  icon?: IconName;
  /** danger (default) or primary confirm button; warn = yellow icon, primary button */
  tone?: 'danger' | 'primary' | 'warn';
}

/** Modal over the panel; resolves true on confirm, false on cancel / ESC / click outside. */
export function confirmDialog(host: HTMLElement, o: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => {
    const tone = o.tone ?? 'danger';
    let unlayer: (() => void) | null = null;
    const done = (v: boolean) => {
      unlayer?.();
      unlayer = null;
      modal.classList.add('out');
      setTimeout(() => modal.remove(), 120);
      resolve(v);
    };
    const cancel = btn({ label: t('common.cancel'), variant: 'default', onclick: () => done(false) });
    const ok = btn({ label: o.confirm, variant: tone === 'danger' ? 'danger' : 'primary', onclick: () => done(true) });
    const modal = h(
      'div',
      { class: 'modal', onmousedown: (e: Event) => e.target === modal && done(false) },
      h(
        'div',
        { class: 'dlg', role: 'alertdialog' },
        h('span', { class: `dic ${tone}` }, icon(o.icon ?? 'alert-triangle', 22)),
        h('div', { class: 'dtx' }, h('b', null, o.title), h('p', null, o.text)),
        h('div', { class: 'dbtn' }, cancel, ok),
      ),
    );
    host.append(modal);
    unlayer = pushLayer(() => {
      unlayer = null;
      done(false);
    });
    cancel.focus();
  });
}
