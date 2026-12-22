// Viewer: streams one stored capture from the server and shows it with its metadata and actions (docs/UI.md).
import type { PanelEntry } from '../../shared/panelops';
import { errText, t } from '../i18n';
import type { I18nKey } from '../i18n';
import type { PanelCtx } from './ctx';
import { Dropdown, KIND_TONE, avatar, btn, chip, clear, copyText, h, icon, idChip, section, tip } from './dom';
import type { IconName } from './icon-names';
import { firstHttpsLink, formatDateTime, formatDuration, formatSize, percent, relativeTime, shortHash } from './format';
import { MediaSession } from './media';
import type { MediaMsg } from './media';
import { newRid } from './rpc';

export interface ViewerHooks {
  /** `patch` null = the entry was deleted */
  onChange(id: string, patch: Partial<PanelEntry> | null): void;
  /** the entry before (-1) / after (1) `id` in the gallery, if any */
  neighbor(id: string, dir: -1 | 1): PanelEntry | null;
}

export class Viewer {
  readonly el: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly status: HTMLElement;
  private readonly side: HTMLElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private entry: PanelEntry | null = null;
  private session: MediaSession | null = null;
  private media: HTMLImageElement | HTMLVideoElement | null = null;
  private msg: HTMLElement | null = null;
  private rid = '';
  private sendTarget = '';
  private verifyState: { ok: boolean; text: string } | 'busy' | null = null;

  constructor(
    private readonly c: PanelCtx,
    private readonly hooks: ViewerHooks,
  ) {
    this.stage = h('div', { class: 'vstage' });
    this.bar = h('i');
    this.status = h('div', { class: 'vstat' });
    this.side = h('div', { class: 'vside' });
    const round = (cls: string, ic: IconName, label: string, run: () => void) => {
      const b = h('button', { type: 'button', class: `vround ${cls}`, onclick: run }, icon(ic, cls === 'cls' ? 18 : 22));
      return tip(b, label);
    };
    this.prevBtn = round('prev', 'chevron-left', t('viewer.prev'), () => this.step(-1));
    this.nextBtn = round('next', 'chevron-right', t('viewer.next'), () => this.step(1));
    this.el = h(
      'div',
      { class: 'viewer' },
      h('div', { class: 'vmedia' }, this.stage, h('div', { class: 'vprog' }, this.bar), this.status, this.prevBtn, this.nextBtn, round('cls', 'x', t('common.close'), () => this.close())),
      this.side,
    );
  }

  get isOpen(): boolean {
    return this.entry !== null;
  }

  open(entry: PanelEntry): void {
    this.release();
    this.entry = entry;
    this.verifyState = null;
    this.el.classList.add('on');
    this.renderSide();
    this.startMedia(entry);
    this.updateNav();
  }

  /** Previous (-1) / next (1) capture of the gallery. */
  step(dir: -1 | 1): void {
    if (!this.entry) return;
    const n = this.hooks.neighbor(this.entry.id, dir);
    if (n) this.open(n);
  }

  private updateNav(): void {
    const e = this.entry;
    this.prevBtn.classList.toggle('dis', !e || !this.hooks.neighbor(e.id, -1));
    this.nextBtn.classList.toggle('dis', !e || !this.hooks.neighbor(e.id, 1));
  }

  private setStatus(text: string): void {
    this.status.textContent = text;
    this.status.classList.toggle('on', text !== '');
  }

  private startMedia(e: PanelEntry): void {
    clear(this.stage);
    this.media = null;
    this.msg = null;
    this.bar.style.width = '0';
    this.setStatus('');
    if (e.thumb) this.stage.append(h('div', { class: 'ph', style: `background-image:url(${e.thumb})` }));
    const isImage = e.kind === 'image';
    const el = isImage ? h('img') : h('video', { controls: true, autoplay: true, loop: true, playsinline: true });
    if (!isImage && e.thumb) (el as HTMLVideoElement).poster = e.thumb;
    el.style.display = 'none';
    this.media = el;
    this.stage.append(el);
    this.rid = newRid();
    const rid = this.rid;
    const show = (url: string) => {
      if (this.media !== el) return;
      el.style.display = '';
      this.stage.querySelector('.ph')?.remove();
      (el as HTMLImageElement).src = url;
    };
    this.session = new MediaSession(rid, e.kind, e.codec, {
      progress: (done, total) => {
        if (rid !== this.rid) return;
        const p = percent(done, total);
        this.bar.style.width = `${p}%`;
        this.setStatus(p >= 100 ? '' : t('viewer.loading', { done: formatSize(done), total: formatSize(total) }));
      },
      ready: (url) => show(url),
      startPlayback: () => {
        if (this.media instanceof HTMLVideoElement) void this.media.play().catch(() => undefined);
      },
      fallback: () => {
        this.setStatus(t('viewer.codecFallback'));
      },
      complete: () => {
        this.bar.style.width = '100%';
        if (this.status.textContent !== t('viewer.codecFallback')) this.setStatus('');
      },
      fail: () => this.showMessage(t('viewer.streamFailed')),
      currentTime: () => (this.media instanceof HTMLVideoElement ? this.media.currentTime : 0),
    });
    void this.c.rpc.call('media', { id: e.id }, rid).then((r) => {
      if (rid !== this.rid) return;
      if (!r.ok) {
        this.session?.dispose();
        this.session = null;
        this.showMessage(r.error === 'no_file' ? (this.elsewhere(e) ? t('viewer.remoteGone') : t('viewer.noFile')) : errText(r.error));
        return;
      }
      const d = r.data as { url?: string; target?: string };
      if (d.url) {
        // https link of an s3 or discord target: the browser loads it directly, nothing is streamed.
        this.session?.dispose();
        this.session = null;
        this.bar.style.width = '100%';
        el.addEventListener('error', () => {
          if (this.media !== el) return;
          el.style.display = 'none';
          this.showMessage(t('viewer.remoteGone'));
        });
        show(d.url);
        const old = d.target ? this.entry?.targets[d.target] : undefined;
        // the stored link may have expired: Open and Copy link get the renewed one
        if (old && old.url !== d.url) this.update({ targets: { ...this.entry!.targets, [d.target!]: { ...old, url: d.url } } });
      }
    });
  }

  /** sent to a target that is not the server's disk */
  private elsewhere(e: PanelEntry): boolean {
    return Object.entries(e.targets).some(([name, r]) => name !== 'disk' && r.ok);
  }

  private showMessage(text: string): void {
    this.msg?.remove();
    this.msg = h('div', { class: 'msg' }, icon('alert-triangle', 18), text);
    this.stage.append(this.msg);
  }

  /** `fxshot:panel:media` piece. */
  onMedia(m: MediaMsg): void {
    if (this.session && m.rid === this.rid) this.session.push(m);
  }

  onMediaError(rid: string): void {
    if (rid === this.rid) {
      this.session?.dispose();
      this.session = null;
      this.showMessage(t('viewer.streamFailed'));
    }
  }

  /** Stops the transfer and frees the media URL. */
  private release(): void {
    if (this.session) {
      this.session.dispose();
      this.session = null;
      this.c.rpc.notify('mediaCancel');
    }
    if (this.media instanceof HTMLVideoElement) {
      this.media.pause();
      this.media.removeAttribute('src');
      this.media.load();
    } else if (this.media) this.media.removeAttribute('src');
    this.media = null;
    this.rid = '';
  }

  close(): void {
    if (!this.entry) return;
    this.release();
    this.entry = null;
    this.el.classList.remove('on');
    clear(this.stage);
    clear(this.side);
  }

  // ---- info column ----

  private kv(ic: IconName, label: I18nKey, value: Node | string | null | undefined, cls = ''): HTMLElement | null {
    if (value === null || value === undefined || value === '') return null;
    return h('div', { class: 'krow' }, icon(ic, 16), h('span', { class: 'k' }, t(label)), h('div', { class: `v ${cls}` }, value));
  }

  private renderSide(): void {
    const e = this.entry;
    if (!e) return;
    const perms = this.c.info.perms;
    const kindLabel = t(`kind.${e.kind}` as I18nKey);
    const who = e.player.name || '?';

    // header: kind chip, "Clip · name", star toggle
    const star = perms.manage
      ? btn({ icon: e.flagged ? 'star-filled' : 'star', variant: 'subtle', tip: e.flagged ? t('viewer.unflag') : t('viewer.setStar'), onclick: () => void this.flag() })
      : e.flagged
        ? h('span', { class: 'btn icon subtle' }, icon('star-filled', 18))
        : null;
    if (star && e.flagged) star.style.color = 'var(--yellow)';
    const head = h('div', { class: 'vhead' }, chip(kindLabel, KIND_TONE[e.kind]), h('h2', { title: `${kindLabel} \u00b7 ${who}` }, `${kindLabel} \u00b7 ${who}`), star);

    // details
    const rel = relativeTime(e.time, Date.now());
    const when = h('span', null, formatDateTime(e.time), rel && h('small', null, t(rel.key, { n: rel.n })));
    const by = e.by ? [e.by.name, e.by.resource, e.by.id !== undefined ? `#${e.by.id}` : undefined].filter(Boolean).join(' ') : null;
    const info = section(
      t('viewer.info'),
      this.kv('user', 'viewer.player', h('span', { style: 'display:contents' }, avatar(who, 20), h('span', null, who), idChip(e.player.id)), 'who'),
      this.kv('calendar', 'viewer.time', when),
      this.kv('database', 'viewer.size', formatSize(e.bytes)),
      this.kv('aspect-ratio', 'viewer.resolution', e.width && e.height ? `${e.width} \u00d7 ${e.height}` : null),
      this.kv('clock', 'viewer.duration', e.durationMs ? formatDuration(e.durationMs) : null),
      this.kv('file', 'viewer.source', t(`source.${e.source}` as I18nKey)),
      this.kv('send', 'viewer.by', by),
      this.kv('message', 'viewer.reason', e.reason),
      e.blank ? h('div', null, chip(t('viewer.blank'), 'yellow', 'alert-triangle')) : null,
    );

    // targets
    const names = Object.keys(e.targets);
    const targets = names.length ? section(t('viewer.targets'), ...names.flatMap((n) => this.targetRows(n, e))) : null;

    // integrity
    const hashRow = h(
      'div',
      { class: 'hrow' },
      icon('hash', 16),
      h('span', { class: 'mono', title: e.sha256 }, `${shortHash(e.sha256)}\u2026`),
      btn({ icon: 'copy', variant: 'subtle', small: true, tip: t('viewer.copyHash'), onclick: () => void this.copy(e.sha256, 'viewer.copied') }),
      h('span', { class: 'grow', style: 'flex:1' }),
      e.signed ? chip(t('viewer.signed'), 'green', 'shield-check') : chip(t('viewer.unsigned')),
    );
    const busy = this.verifyState === 'busy';
    const verifyBtn = btn({ label: t(busy ? 'viewer.verifying' : 'viewer.verify'), icon: busy ? 'loader-2' : 'shield-check', variant: 'default', small: true, disabled: busy || !e.hasFile, onclick: () => void this.verify() });
    if (busy) verifyBtn.classList.add('spin');
    const vs = this.verifyState;
    const result =
      vs && vs !== 'busy'
        ? h('div', { class: `vres ${vs.ok ? 'ok' : 'no'}` }, icon(vs.ok ? 'shield-check' : 'shield-x', 16), h('span', null, h('b', { style: 'font-weight:500' }, t(vs.ok ? 'viewer.verified' : 'viewer.notVerified')), ` \u00b7 ${vs.text}`))
        : null;
    const integrity = section(t('viewer.integrity'), hashRow, h('div', null, verifyBtn), result);

    // action bar
    const act = h('div', { class: 'vact' });
    if (perms.manage && this.c.info.targets.length && e.hasFile) {
      const dd = new Dropdown(
        this.c.info.targets.map((n) => ({ value: n, label: n })),
        this.c.info.targets.includes(this.sendTarget) ? this.sendTarget : this.c.info.targets[0]!,
        { placeholder: t('viewer.sendTo'), leading: 'send', up: true, onChange: (v) => (this.sendTarget = v) },
      );
      act.append(h('div', { class: 'srow' }, dd.el, btn({ label: t('viewer.send'), icon: 'send', variant: 'primary', onclick: () => void this.send(dd.value) })));
    }
    const link = firstHttpsLink(e.targets);
    const row = h('div', { class: 'brow' });
    row.append(btn({ label: t('viewer.copyLink'), icon: 'link', variant: 'default', disabled: !link, tip: link ? '' : t('viewer.noLink'), onclick: () => link && void this.copy(link.url, 'viewer.copied') }));
    if (perms.live && this.c.info.features.live && this.c.isOnline(e.player.id)) row.append(btn({ icon: 'eye', variant: 'soft', tip: t('viewer.watch'), onclick: () => this.watch() }));
    if (perms.manage) row.append(btn({ icon: 'trash', variant: 'danger', tip: t('viewer.delete'), onclick: () => void this.remove() }));
    act.append(row);

    clear(this.side);
    this.side.append(head, h('div', { class: 'vbody' }, info, targets, integrity), act);
  }

  private targetRows(name: string, e: PanelEntry): HTMLElement[] {
    const r = e.targets[name]!;
    const link = r.ok && r.url ? r.url : '';
    const rows = [
      h(
        'div',
        { class: 'trow' },
        h('span', { class: r.ok ? 'ok' : 'no' }, icon(r.ok ? 'circle-check' : 'circle-x', 16)),
        h('span', { class: 'tn' }, name),
        !r.ok && h('span', { class: 'er' }, errText(r.error ?? 'target_failed')),
      ),
    ];
    if (link) {
      rows.push(
        h(
          'div',
          { class: 'lnk' },
          h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', title: link }, link.replace(/^https?:\/\//, '')),
          btn({ icon: 'copy', variant: 'subtle', small: true, tip: t('common.copy'), onclick: () => void this.copy(link, 'viewer.copied') }),
        ),
      );
    }
    return rows;
  }

  private async copy(text: string, ok: I18nKey): Promise<void> {
    this.c.toast.show((await copyText(text)) ? t(ok) : t('viewer.copyFailed'), 'info');
  }

  private async verify(): Promise<void> {
    const e = this.entry;
    if (!e) return;
    this.verifyState = 'busy';
    this.renderSide();
    const r = await this.c.rpc.call('verify', { id: e.id });
    if (this.entry?.id !== e.id) return;
    if (!r.ok) this.verifyState = { ok: false, text: errText(r.error) };
    else {
      const d = r.data as { ok: boolean; reason: string };
      this.verifyState = d.ok ? { ok: true, text: t('viewer.verify.ok') } : { ok: false, text: t('viewer.verify.fail', { reason: t(`verify.reason.${d.reason}` as I18nKey) }) };
    }
    this.renderSide();
  }

  private async flag(): Promise<void> {
    const e = this.entry;
    if (!e) return;
    const on = !e.flagged;
    const r = await this.c.rpc.call(on ? 'flag' : 'unflag', { id: e.id });
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    this.update({ flagged: on });
    this.c.toast.show(on ? t('viewer.flagged') : t('viewer.unflagged'), 'ok');
  }

  private async remove(): Promise<void> {
    const e = this.entry;
    if (!e) return;
    const yes = await this.c.confirm({ title: t('viewer.confirmTitle'), text: t('viewer.confirmText'), confirm: t('viewer.delete.yes'), icon: 'trash' });
    if (!yes || this.entry?.id !== e.id) return;
    const r = await this.c.rpc.call('delete', { id: e.id });
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    this.c.toast.show(t('viewer.deleted'), 'ok');
    this.close();
    this.hooks.onChange(e.id, null);
  }

  private async send(target: string): Promise<void> {
    const e = this.entry;
    if (!e || !target) return;
    const r = await this.c.rpc.call('sendTo', { id: e.id, target }, undefined, 120_000);
    if (!r.ok) return this.c.toast.show(errText(r.error), 'err');
    const d = r.data as { url?: string };
    this.c.toast.show(t('viewer.sent', { target }), 'ok');
    this.update({ targets: { ...e.targets, [target]: { ok: true, ...(d.url ? { url: d.url } : {}) } } });
  }

  private watch(): void {
    const e = this.entry;
    if (!e) return;
    this.close();
    this.c.watch(e.player.id, e.player.name);
  }

  private update(patch: Partial<PanelEntry>): void {
    if (!this.entry) return;
    this.entry = { ...this.entry, ...patch };
    this.hooks.onChange(this.entry.id, patch);
    this.renderSide();
  }
}
