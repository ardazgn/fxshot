// Settings tab: the config.json values that an admin with `fxshot.settings` may change. Edits are collected and sent
// together with Save; the server answers with what counts now.
import type { PanelInfo } from '../../shared/panelops';
import { MAX_SIZE_GB, SETTING_GROUPS, raisesReplayLoad } from '../../shared/settings';
import type { SettingGroup, SettingSpec, SettingValue, SettingsInfo } from '../../shared/settings';
import { IMAGE_QUALITY_PRESETS, VIDEO_QUALITY_PRESETS } from '../../shared/options';
import { errText, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { Dropdown, Segmented, Stepper, btn, clear, field, h, icon, pageHeader, setDisabled, skel, tip } from './dom';
import type { IconName } from './icon-names';
import { formatSize } from './format';

const GB = 1024 ** 3;
const GROUP_ICON: Record<SettingGroup, IconName> = { replay: 'history', report: 'message', capture: 'camera', live: 'broadcast', storage: 'database', watermark: 'photo' };
const HINTS: readonly string[] = ['replay.enabled', 'report.replaySeconds', 'defaultClip.quality', 'live.maxSessions', 'live.notifyPlayer', 'retention.days', 'retention.maxTotalBytes', 'retention.warnTotalBytes', 'watermark.text'];

const label = (path: string) => t(`set.${path}` as I18nKey);

/** How a value reads in the "config.json says" tooltip and in the lists. */
function show(s: SettingSpec, v: SettingValue): string {
  switch (s.type) {
    case 'bool':
      return t(v ? 'set.on' : 'set.off');
    case 'size':
      return v === 0 ? t('set.off') : formatSize(Number(v));
    case 'quality': {
      const preset = Object.entries(s.scale === 'image' ? IMAGE_QUALITY_PRESETS : VIDEO_QUALITY_PRESETS).find(([, n]) => n === v);
      return preset ? t(`quality.${preset[0]}` as I18nKey) : `${Math.round(Number(v) * 100)}%`;
    }
    case 'enum':
      return s.path === 'watermark.position' ? t(`set.pos.${v}` as I18nKey) : String(v).toUpperCase();
    case 'int':
    case 'pick':
      if (s.unit === 's') return t('players.seconds', { n: Number(v) });
      return s.unit === 'fps' ? `${v} FPS` : s.unit === 'p' ? `${v}p` : s.unit === 'days' ? `${v} ${t('set.days')}` : String(v);
    default:
      return String(v);
  }
}

export class SettingsTab {
  readonly el: HTMLElement;
  private readonly body = h('div', { class: 'pbody' });
  private readonly save: HTMLButtonElement;
  private readonly undo: HTMLButtonElement;
  private data: SettingsInfo | null = null;
  private edits: Record<string, SettingValue> = {};
  private busy = false;

  constructor(
    private readonly c: PanelCtx,
    /** a save went through: `info` is what the panel would be opened with now */
    private readonly onSaved: (info: PanelInfo) => void,
  ) {
    const head = pageHeader(t('tab.settings'), t('set.subtitle'), () => c.close());
    this.undo = btn({ label: t('set.undo'), variant: 'subtle', disabled: true, onclick: () => this.render() });
    this.save = btn({ label: t('warn.save'), variant: 'primary', disabled: true, onclick: () => void this.submit() });
    head.actions.append(this.undo, this.save);
    this.body.append(h('div', { class: 'sgrid' }, ...[0, 1, 2, 3].map(() => skel('', 'height:180px'))));
    this.el = h('section', { class: 'page' }, head.el, this.body);
  }

  /** Reads the values when the tab is shown, unless there are edits to lose. */
  setActive(on: boolean): void {
    if (on && !this.dirty) void this.load();
  }

  get scroll(): number {
    return this.body.scrollTop;
  }

  get dirty(): boolean {
    return Object.keys(this.edits).length > 0;
  }

  get current(): SettingsInfo | null {
    return this.data;
  }

  /** Shows an answer of the server. */
  use(data: SettingsInfo, scroll = this.scroll): void {
    this.data = data;
    this.render();
    this.body.scrollTop = scroll;
  }

  private async load(): Promise<void> {
    const r = await this.c.rpc.call('settings');
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    if (!this.dirty) this.use(r.data as SettingsInfo);
  }

  private value(path: string): SettingValue {
    return this.edits[path] ?? this.data!.values[path]!;
  }

  private render(): void {
    if (!this.data) return;
    const scroll = this.scroll;
    this.edits = {};
    clear(this.body);
    this.body.append(
      h('div', { class: 'sgrid' }, ...(Object.keys(SETTING_GROUPS) as SettingGroup[]).map((g) => this.group(g))),
      h('p', { class: 'snote' }, icon('info-circle', 16), t('set.note')),
    );
    this.body.scrollTop = scroll;
    this.changed();
  }

  private group(g: SettingGroup): HTMLElement {
    const card = h('section', { class: 'sgroup' }, h('header', null, icon(GROUP_ICON[g], 18), h('b', null, t(`set.group.${g}`))));
    const master = SETTING_GROUPS[g][0] as SettingSpec;
    const dim = () => card.classList.toggle('off', master.type === 'bool' && this.value(master.path) === false);
    for (const spec of SETTING_GROUPS[g] as readonly SettingSpec[]) card.append(this.row(spec, dim));
    dim();
    return card;
  }

  private row(s: SettingSpec, onEdit: () => void): HTMLElement {
    const d = this.data!;
    const now = d.values[s.path]!;
    const edited = h('div', { class: 'srow' });
    const set = (v: SettingValue) => {
      if (v === now) delete this.edits[s.path];
      else this.edits[s.path] = v;
      edited.classList.toggle('edited', s.path in this.edits);
      onEdit();
      this.changed();
    };
    let mark: HTMLElement | false = false;
    if (d.changed.includes(s.path)) {
      const file = show(s, d.file[s.path]!);
      mark = tip(h('button', { type: 'button', class: 'sback', onclick: () => void this.reset(s.path, file) }, icon('refresh', 14)), t('set.back', { v: file }));
    }
    edited.append(
      h('div', { class: 'stx' }, h('span', null, label(s.path), mark), HINTS.includes(s.path) && h('small', null, t(`set.hint.${s.path}` as I18nKey))),
      this.control(s, now, set),
    );
    return edited;
  }

  private control(s: SettingSpec, now: SettingValue, set: (v: SettingValue) => void): HTMLElement {
    const pick = (values: readonly SettingValue[]) => {
      // a value from config.json that is not offered here stays selectable
      const all = values.includes(now) ? [...values] : [...values, now].sort((a, b) => Number(a) - Number(b));
      return new Dropdown(all.map((v) => ({ value: String(v), label: show(s, v) })), String(now), {
        placeholder: '',
        width: 150,
        onChange: (v) => set(all.find((x) => String(x) === v)!),
      }).el;
    };
    switch (s.type) {
      case 'bool': {
        const el = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-label': label(s.path) }, h('i'));
        const paint = (v: boolean) => el.setAttribute('aria-checked', String(v));
        el.addEventListener('click', () => {
          const v = el.getAttribute('aria-checked') !== 'true';
          paint(v);
          set(v);
        });
        paint(now === true);
        return el;
      }
      case 'int':
        return this.stepper(s.min, s.max, Number(now), s.unit === 's' ? t('set.sec') : s.unit === 'days' ? t('set.days') : '', set);
      case 'size':
        // whole GB; a finer value from config.json counts as unchanged until the number is touched
        return this.stepper(0, MAX_SIZE_GB, Math.round(Number(now) / GB), 'GB', (gb) => set(gb === Math.round(Number(now) / GB) ? now : gb * GB));
      case 'pick': {
        const cap = s.path === 'defaultClip.fps' ? this.data!.caps.maxFps : s.path === 'defaultClip.height' ? this.data!.caps.maxVideoHeight : s.max;
        return pick(s.options.filter((v) => v <= cap));
      }
      case 'quality':
        return pick(Object.values(s.scale === 'image' ? IMAGE_QUALITY_PRESETS : VIDEO_QUALITY_PRESETS));
      case 'enum':
        if (s.options.length > 3) return pick(s.options);
        return new Segmented(s.options.map((v) => ({ value: v, label: show(s, v) })), String(now), set).el;
      case 'text': {
        const f = field({ placeholder: '', maxlength: s.max, oninput: () => set(f.input.value.trim()) });
        f.input.value = String(now);
        f.el.classList.add('wide');
        return f.el;
      }
    }
  }

  private stepper(min: number, max: number, now: number, unit: string, set: (v: number) => void): HTMLElement {
    const s = new Stepper(min, max, now, set, unit);
    // typing counts at once, not only after the field is left
    s.input.addEventListener('input', () => set(s.value));
    return s.el;
  }

  private changed(): void {
    setDisabled(this.save, !this.dirty || this.busy);
    setDisabled(this.undo, !this.dirty || this.busy);
  }

  private async reset(path: string, file: string): Promise<void> {
    if (this.dirty) return this.c.toast.show(t('set.saveFirst'), 'warn');
    if (await this.send({ [path]: this.data!.file[path]! })) this.c.toast.show(t('set.backDone', { name: label(path), v: file }), 'ok');
  }

  private async submit(): Promise<void> {
    const set = { ...this.edits };
    if (set['watermark.text'] === '') return this.c.toast.show(t('set.emptyText'), 'warn');
    if (this.value('report.enabled') && !this.value('report.screenshot') && !this.value('replay.enabled')) return this.c.toast.show(t('set.emptyReport'), 'warn', undefined, 7000);
    if (!(await this.send(set))) return;
    // e.g. a clip length above the longest clip
    const held = Object.keys(set).filter((p) => this.data!.values[p] !== set[p]);
    if (held.length > 0) this.c.toast.show(t('set.held', { names: held.map(label).join(', ') }), 'warn', undefined, 7000);
    else this.c.toast.show(t('set.saved'), 'ok');
  }

  /** Asks where a change has a price, then stores it. */
  private async send(set: Record<string, SettingValue>): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.changed();
    try {
      if (raisesReplayLoad(this.data!.values, set) && !(await this.c.confirm({ title: t('set.replayTitle'), text: t('set.replayText'), confirm: t('warn.save'), icon: 'alert-triangle', tone: 'warn' }))) return false;
      if ('retention.days' in set || 'retention.maxTotalBytes' in set) {
        const r = await this.c.rpc.call('settingsSave', { set, dryRun: true });
        if (!r.ok) return this.fail(r.error);
        const p = r.data as { count: number; bytes: number };
        if (p.count > 0 && !(await this.c.confirm({ title: t('clean.sureTitle', { n: p.count }), text: t('set.deleteText', { size: formatSize(p.bytes) }), confirm: t('set.deleteYes'), icon: 'trash' }))) return false;
      }
      const r = await this.c.rpc.call('settingsSave', { set });
      if (!r.ok) return this.fail(r.error);
      const { info, ...data } = r.data as SettingsInfo & { info: PanelInfo };
      this.use(data);
      this.onSaved(info);
      return true;
    } finally {
      this.busy = false;
      this.changed();
    }
  }

  private fail(code: string): false {
    this.c.toast.show(errText(code), 'err');
    return false;
  }
}
