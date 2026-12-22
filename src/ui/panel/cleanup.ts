// Dialogs of the gallery: bulk delete (filters, a live preview from the server, then a confirmation) and the storage
// warning limit.
import { WARN_MAX_GB, amountFilter } from '../../shared/cleanup';
import type { StorageInfo } from '../../shared/cleanup';
import type { CaptureKind } from '../../shared/protocol';
import { errText, t } from '../i18n';
import type { PanelCtx } from './ctx';
import { Dropdown, Segmented, Stepper, btn, clear, confirmDialog, field, h, icon, pushLayer, setDisabled } from './dom';
import { formatDateTime, formatSize } from './format';

const GB = 1024 ** 3;
const AGES = [1, 7, 14, 30, 90];

interface Preview {
  count: number;
  bytes: number;
  players: string[];
  playerCount: number;
  oldest?: string;
  newest?: string;
  kept: number;
  until: string;
}

const row = (label: string, el: HTMLElement) => h('div', { class: 'crow' }, h('span', null, label), el);

/** Shows `dlg` as a modal over `host` (ESC and a click outside close it); returns the close function. */
function openModal(host: HTMLElement, dlg: HTMLElement, onClose?: () => void): () => void {
  let unlayer: (() => void) | null = null;
  const close = () => {
    onClose?.();
    unlayer?.();
    unlayer = null;
    modal.classList.add('out');
    setTimeout(() => modal.remove(), 120);
  };
  const modal = h('div', { class: 'modal', onmousedown: (e: Event) => e.target === modal && close() }, dlg);
  host.append(modal);
  unlayer = pushLayer(() => {
    unlayer = null;
    close();
  });
  return close;
}

/** Opens the bulk delete over `host`; `onDone` runs after something was deleted. */
export function cleanupDialog(host: HTMLElement, c: PanelCtx, start: { player: string; kind: CaptureKind | '' }, onDone: () => void): void {
  let gen = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: { preview: Preview; args: Record<string, unknown> } | null = null;
  let busy = false;
  const changed = () => {
    last = null;
    setDisabled(del, true);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 250);
  };
  const player = field({ icon: 'user', placeholder: t('clean.player'), oninput: changed, maxlength: 64 });
  player.input.value = start.player;
  const kind = new Segmented<CaptureKind | ''>(
    [
      { value: '', label: t('common.all') },
      { value: 'image', label: t('kind.image') },
      { value: 'video', label: t('kind.video') },
      { value: 'replay', label: t('kind.replay') },
    ],
    start.kind,
    changed,
  );
  const age = new Dropdown([{ value: '0', label: t('clean.age.any') }, ...AGES.map((n) => ({ value: String(n), label: t('clean.age.days', { n }) }))], '0', {
    placeholder: '',
    width: 220,
    onChange: changed,
  });
  const amount = new Dropdown(
    [
      ...[10, 50, 100].map((n) => ({ value: `n${n}`, label: t('clean.amount.count', { n }) })),
      ...[1, 5, 10].map((n) => ({ value: `g${n}`, label: t('clean.amount.size', { n }) })),
      { value: 'all', label: t('clean.amount.all') },
    ],
    'n10',
    { placeholder: '', width: 220, onChange: changed },
  );
  const stars = new Segmented<'keep' | 'too'>(
    [
      { value: 'keep', label: t('clean.stars.keep') },
      { value: 'too', label: t('clean.stars.too') },
    ],
    'keep',
    changed,
  );
  const out = h('div', { class: 'cprev' });
  const cancel = btn({ label: t('common.cancel'), variant: 'default', onclick: () => close() });
  const del = btn({ label: t('common.delete'), icon: 'trash', variant: 'danger', disabled: true, onclick: () => void run() });
  const dlg = h(
    'div',
    { class: 'dlg clean', role: 'dialog', 'aria-label': t('clean.title') },
    h('span', { class: 'dic danger' }, icon('trash', 22)),
    h('div', { class: 'dtx' }, h('b', null, t('clean.title')), h('p', null, t('clean.text'))),
    h('div', { class: 'cform' }, row(t('clean.who'), player.el), row(t('clean.kind'), kind.el), row(t('clean.age'), age.el), row(t('clean.amount'), amount.el), row(t('clean.stars'), stars.el)),
    out,
    h('div', { class: 'dbtn' }, cancel, del),
  );

  function args(): Record<string, unknown> {
    const p = player.input.value.trim();
    return {
      keepFlagged: stars.value === 'keep',
      ...(p ? { player: p } : {}),
      ...(kind.value ? { kind: kind.value } : {}),
      ...(age.value !== '0' ? { olderThanDays: Number(age.value) } : {}),
      ...amountFilter(amount.value),
    };
  }

  async function refresh(): Promise<void> {
    const my = ++gen;
    const a = args();
    const r = await c.rpc.call('cleanup', { ...a, dryRun: true });
    if (my !== gen) return;
    clear(out);
    if (!r.ok) return void out.append(errText(r.error));
    const p = r.data as Preview;
    if (p.count === 0) out.append(h('b', null, t('clean.none')));
    else {
      const more = p.playerCount - p.players.length;
      out.append(
        h('b', null, t('clean.found', { n: p.count, size: formatSize(p.bytes) })),
        h('span', null, p.players.join(', ') + (more > 0 ? ` +${more}` : '')),
        h('span', null, p.oldest === p.newest ? formatDateTime(p.oldest!) : `${formatDateTime(p.oldest!)} - ${formatDateTime(p.newest!)}`),
      );
    }
    if (p.kept > 0) out.append(h('span', null, t('clean.kept', { n: p.kept })));
    last = { preview: p, args: a };
    setDisabled(del, p.count === 0);
  }

  async function run(): Promise<void> {
    if (!last || busy) return;
    const { preview: p, args: a } = last;
    const yes = await confirmDialog(host, {
      title: t('clean.sureTitle', { n: p.count }),
      text: t('clean.sure', { size: formatSize(p.bytes) }),
      confirm: t('viewer.delete.yes'),
      icon: 'trash',
    });
    if (!yes) return;
    busy = true;
    setDisabled(del, true);
    const r = await c.rpc.call('cleanup', { ...a, dryRun: false, until: p.until, through: p.newest }, undefined, 120_000);
    busy = false;
    close();
    if (!r.ok) c.toast.show(errText(r.error), 'err');
    else {
      const d = r.data as { deleted: number; bytes: number };
      c.toast.show(t('clean.done', { n: d.deleted, size: formatSize(d.bytes) }), 'ok');
    }
    onDone();
  }

  const close = openModal(host, dlg, () => {
    gen++;
    if (timer) clearTimeout(timer);
  });
  cancel.focus();
  void refresh();
}

/** Opens the storage warning limit over `host`; `onSaved` runs after it was changed. */
export function warnLimitDialog(host: HTMLElement, c: PanelCtx, s: StorageInfo, onSaved: () => void): void {
  const toGb = (bytes: number) => Math.max(1, Math.round(bytes / GB));
  const note = h('div', { class: 'cprev' });
  const refresh = () => {
    const on = state.value === 'on';
    limitRow.style.display = on ? '' : 'none';
    clear(note);
    note.append(h('b', null, t('warn.now', { n: s.count, size: formatSize(s.bytes) })));
    if (s.maxBytes > 0) note.append(h('span', null, t('store.auto', { size: formatSize(s.maxBytes) })));
    if (on && s.maxBytes > 0 && limit.value * GB >= s.maxBytes) note.append(h('span', { class: 'cwarn' }, t('warn.never')));
  };
  const state = new Segmented<'on' | 'off'>(
    [
      { value: 'on', label: t('warn.on') },
      { value: 'off', label: t('warn.off') },
    ],
    s.warnBytes > 0 ? 'on' : 'off',
    () => refresh(),
  );
  const limit = new Stepper(1, WARN_MAX_GB, toGb(s.warnBytes || s.defaultWarnBytes || 10 * GB), () => refresh(), 'GB');
  limit.input.addEventListener('input', () => refresh());
  const limitRow = row(t('warn.limit'), limit.el);
  const save = async (gb: number | null) => {
    const r = await c.rpc.call('warnLimit', { gb });
    if (!r.ok) return c.toast.show(errText(r.error), 'err');
    close();
    const now = (r.data as StorageInfo).warnBytes;
    c.toast.show(now > 0 ? t('warn.saved', { size: formatSize(now) }) : t('warn.savedOff'), 'ok');
    onSaved();
  };
  const reset = btn({
    label: s.defaultWarnBytes > 0 ? t('warn.reset', { size: formatSize(s.defaultWarnBytes) }) : t('warn.resetOff'),
    variant: 'subtle',
    onclick: () => void save(null),
  });
  reset.style.marginRight = 'auto';
  const cancel = btn({ label: t('common.cancel'), variant: 'default', onclick: () => close() });
  const dlg = h(
    'div',
    { class: 'dlg clean', role: 'dialog', 'aria-label': t('warn.title') },
    h('span', { class: 'dic warn' }, icon('alert-triangle', 22)),
    h('div', { class: 'dtx' }, h('b', null, t('warn.title')), h('p', null, t('warn.text'))),
    h('div', { class: 'cform' }, row(t('warn.state'), state.el), limitRow),
    note,
    h('div', { class: 'dbtn' }, s.warnBytes !== s.defaultWarnBytes && reset, cancel, btn({ label: t('warn.save'), variant: 'primary', onclick: () => void save(state.value === 'on' ? limit.value : 0) })),
  );
  refresh();
  const close = openModal(host, dlg);
  cancel.focus();
}
