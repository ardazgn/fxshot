import { describe, expect, it } from 'vitest';
import { EN, TR, errText, getLocale, setLocale, t } from '../src/ui/i18n';
import type { I18nKey } from '../src/ui/i18n';
import { AVATAR_COLORS, avatarColor, clampInt, clampSeconds, dayKey, dayLabel, detectWebmCodec, formatClock, groupByDay, hexToRgba, initials, isHexColor, pingTone, presetsUpTo, filtersToQuery, firstHttpsLink, formatDateTime, formatDuration, formatSize, mseMime, percent, relativeTime, shortHash } from '../src/ui/panel/format';
import { LiveStats } from '../src/ui/panel/livestats';
import { ERROR_CODES } from '../src/shared/errors';
import { PanelBridge } from '../src/client/panel';
import type { NuiMessage } from '../src/shared/protocol';

describe('i18n tables', () => {
  it('en and tr have identical key sets and no empty strings', () => {
    expect(Object.keys(TR).sort()).toEqual(Object.keys(EN).sort());
    for (const [k, v] of Object.entries(TR)) expect(v.trim(), k).not.toBe('');
  });

  it('placeholders match between languages', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(EN) as I18nKey[]) expect(vars(TR[k]), k).toEqual(vars(EN[k]));
  });

  it('turkish uses its own letters', () => {
    const all = Object.values(TR).join(' ');
    for (const ch of ['ç', 'ğ', 'ı', 'ö', 'ş', 'ü']) expect(all).toContain(ch);
  });

  it('translates and interpolates; unknown locale falls back to English', () => {
    setLocale('tr');
    expect(getLocale()).toBe('tr');
    expect(t('live.watching', { name: 'Ali', id: 3 })).toBe('Ali (#3) izleniyor');
    setLocale('de');
    expect(getLocale()).toBe('en');
    expect(t('live.watching', { name: 'Ali', id: 3 })).toBe('Watching Ali (#3)');
    expect(t('toast.timeout')).toBe(EN['toast.timeout']);
  });

  it('has a message for every server error code the panel can show', () => {
    for (const c of [...ERROR_CODES, 'not_found', 'no_file', 'live_off', 'watch_limit']) expect(`err.${c}` in EN, c).toBe(true);
    expect(errText('weird')).toBe('Error: weird');
  });

  it('has a verify reason text for every verify result', () => {
    for (const r of ['not_found', 'no_file', 'file_missing', 'hash_mismatch', 'unsigned', 'bad_signature', 'no_secret']) expect(`verify.reason.${r}` in EN, r).toBe(true);
  });
});

describe('panel format helpers', () => {
  it('formats sizes', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(1023)).toBe('1023 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(5 * 1048576)).toBe('5.0 MB');
    expect(formatSize(435.5 * 1048576)).toBe('436 MB');
    expect(formatSize(3 * 1073741824)).toBe('3.0 GB');
    expect(formatSize(-1)).toBe('-');
    expect(formatSize(NaN)).toBe('-');
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(7400)).toBe('0:07');
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
    expect(formatDuration(-5)).toBe('-');
  });

  it('formats local time and relative age', () => {
    expect(formatDateTime(new Date(2026, 11, 16, 14, 5, 9).toISOString())).toBe('2026-12-16 14:05:09');
    expect(formatDateTime('garbage')).toBe('-');
    const now = Date.UTC(2026, 11, 16, 12, 0, 0);
    const ago = (s: number) => relativeTime(new Date(now - s * 1000).toISOString(), now);
    expect(ago(5)).toEqual({ key: 'time.now', n: 0 });
    expect(ago(125)).toEqual({ key: 'time.min', n: 2 });
    expect(ago(3 * 3600 + 5)).toEqual({ key: 'time.hour', n: 3 });
    expect(ago(2 * 86400)).toEqual({ key: 'time.day', n: 2 });
    expect(ago(-100)).toEqual({ key: 'time.now', n: 0 }); // clock skew
    expect(relativeTime('x', now)).toBeNull();
  });

  it('maps gallery filters to list args', () => {
    const empty = { player: '', text: '', kind: '' as const, source: '', flagged: 'all' };
    expect(filtersToQuery(empty)).toEqual({});
    expect(filtersToQuery({ player: ' Bob ', text: ' x ', kind: 'video', source: 'panel', flagged: 'only' }, 'cur|1')).toEqual({ player: 'Bob', text: 'x', kind: 'video', source: 'panel', flagged: true, before: 'cur|1' });
    expect(filtersToQuery({ ...empty, flagged: 'only' })).toEqual({ flagged: true });
  });

  it('detects the WebM codec from the head', () => {
    const make = (id: string) => {
      const b = new Uint8Array(200);
      b.set([0x1a, 0x45, 0xdf, 0xa3]);
      b.set(new TextEncoder().encode(id), 120);
      return b;
    };
    expect(detectWebmCodec(make('V_VP9'))).toBe('vp9');
    expect(detectWebmCodec(make('V_VP8'))).toBe('vp8');
    expect(detectWebmCodec(make('V_AV1'))).toBeNull();
    expect(detectWebmCodec(new Uint8Array(0))).toBeNull();
    expect(mseMime('vp9')).toBe('video/webm; codecs="vp9"');
  });

  it('picks the first https link and short hashes', () => {
    expect(firstHttpsLink({ a: { ok: true, url: 'http://x' }, b: { ok: false, url: 'https://bad' }, c: { ok: true, url: 'https://good' } })).toEqual({ name: 'c', url: 'https://good' });
    expect(firstHttpsLink({})).toBeNull();
    expect(shortHash('abcdef0123456789abcdef')).toBe('abcdef0123456789');
  });

  it('clamps numbers and computes percentages', () => {
    expect(clampInt('12', 1, 30, 10)).toBe(12);
    expect(clampInt('99', 1, 30, 10)).toBe(30);
    expect(clampInt('-4', 1, 30, 10)).toBe(1);
    expect(clampInt('abc', 1, 30, 10)).toBe(10);
    expect(percent(50, 200)).toBe(25);
    expect(percent(300, 200)).toBe(100);
    expect(percent(1, 0)).toBe(0);
  });
});

describe('LiveStats', () => {
  it('counts fps and kbit/s over a sliding window', () => {
    const s = new LiveStats();
    for (let i = 0; i < 15; i++) {
      s.onArrive(1000 + i * 66, i * 66_000, 5000);
      s.onDraw(1000 + i * 66);
    }
    expect(s.fps(1990)).toBe(15);
    expect(s.kbps(1990)).toBe(Math.round((15 * 5000 * 8) / 1000));
    expect(s.fps(3500)).toBe(0);
    expect(s.kbps(10_000)).toBe(0);
  });

  it('estimates latency as the drift above the best case and counts nothing at start', () => {
    const s = new LiveStats();
    expect(s.latencyMs()).toBe(0);
    s.onArrive(1000, 0, 100); // base drift 1000
    s.onArrive(1100, 100_000, 100); // same drift: no extra delay
    expect(s.latencyMs()).toBe(0);
    s.onArrive(1400, 200_000, 100); // arrived 200 ms later than the pace of production
    expect(s.latencyMs()).toBe(200);
    s.reset();
    expect(s.latencyMs()).toBe(0);
  });
});

describe('PanelBridge (client side of the panel)', () => {
  function rig() {
    const nui: NuiMessage[] = [];
    const focus: boolean[] = [];
    const server: unknown[][] = [];
    const block: boolean[] = [];
    const timers: (() => void)[] = [];
    const b = new PanelBridge({
      sendNui: (m) => nui.push(m),
      setFocus: (on) => focus.push(on),
      emitServer: (...a) => server.push(a),
      blockControls: (on) => block.push(on),
      setTimeout: (fn) => timers.push(fn),
    });
    return { b, nui, focus, server, block, timers };
  }

  it('opens: focus, controls blocked, NUI told', () => {
    const r = rig();
    r.b.onOpen({ perms: { panel: true } });
    expect(r.b.open).toBe(true);
    expect(r.focus).toEqual([true]);
    expect(r.block).toEqual([true]);
    expect(r.nui).toEqual([{ type: 'panel', ev: 'open', data: { perms: { panel: true } } }]);
    r.b.onOpen('garbage');
    expect(r.nui).toHaveLength(1);
  });

  it('forwards valid ops to the server, drops malformed ones and ignores ops while closed', () => {
    const r = rig();
    r.b.onNui({ op: 'players', rid: 'a1', args: {} });
    expect(r.server).toEqual([]);
    r.b.onOpen({});
    r.b.onNui({ op: 'players', rid: 'a1', args: { x: 1 } });
    r.b.onNui({ op: 'bad op', rid: 'a2' });
    r.b.onNui({ op: 'players', rid: 'bad rid' });
    r.b.onNui({ op: 'players' });
    r.b.onNui(null);
    r.b.onNui({ op: 7, rid: 'a3' });
    expect(r.server).toEqual([['players', 'a1', { x: 1 }]]);
  });

  it('close drops focus, hides the NUI and releases the controls shortly after', () => {
    const r = rig();
    r.b.onOpen({});
    r.b.onNui({ op: 'close' });
    expect(r.b.open).toBe(false);
    expect(r.focus).toEqual([true, false]);
    expect(r.nui[r.nui.length - 1]).toEqual({ type: 'panel', ev: 'close', data: {} });
    expect(r.block).toEqual([true]);
    r.timers[0]!();
    expect(r.block).toEqual([true, false]);
  });

  it('closing ends every live view on the server, also one whose answer is still on the way', () => {
    const r = rig();
    r.b.onOpen({});
    for (const p of [5, 6, 7, 8]) r.b.onNui({ op: 'liveStart', rid: `a${p}`, args: { player: p } });
    r.b.onNui({ op: 'liveStop', rid: 'b', args: { player: 6 } });
    r.b.onEv('liveEnded', { player: 7, reason: 'timeout' });
    r.server.length = 0;
    r.b.onNui({ op: 'close' });
    r.b.onNui({ op: 'liveStop', rid: 'late', args: { player: 5 } }); // the page's own, after close: not needed any more
    expect(r.server.map((x) => [x[0], x[2]])).toEqual([['liveStop', { player: 5 }], ['liveStop', { player: 8 }]]);
    r.b.close();
    expect(r.server).toHaveLength(2);
  });

  it('an open panel keeps its live views when an export only moves it, not when it is built again', () => {
    const r = rig();
    r.b.onOpen({});
    r.b.onNui({ op: 'liveStart', rid: 'a', args: { player: 5 } });
    r.server.length = 0;
    r.b.onOpen({ start: { tab: 'live', player: 6 } });
    expect(r.server).toEqual([]);
    r.b.onOpen({});
    expect(r.server.map((x) => x[0])).toEqual(['liveStop']);
  });

  it('forwards WebRTC signaling to the NUI only while open and only when valid (9.10.1)', () => {
    const r = rig();
    r.b.onRtc('s1', '10', { t: 'offer', sdp: 'v=0' });
    expect(r.nui).toEqual([]);
    r.b.onOpen({});
    r.b.onRtc('s1', '10', { t: 'offer', sdp: 'v=0', evil: 1 });
    r.b.onRtc('s1', 10, { t: 'bye' });
    r.b.onRtc('s1', 'x', { t: 'bye' });
    r.b.onRtc(5, '10', { t: 'bye' });
    r.b.onRtc('s1', '10', { t: 'nope' });
    r.b.onRtc('s1', '10', null);
    expect(r.nui.slice(1)).toEqual([
      { type: 'panel', ev: 'rtc', data: { sid: 's1', peer: '10', msg: { t: 'offer', sdp: 'v=0' } } },
      { type: 'panel', ev: 'rtc', data: { sid: 's1', peer: '10', msg: { t: 'bye' } } },
    ]);
  });

  it('forwards answers, events, media pieces and live frames only while open', () => {
    const r = rig();
    r.b.onRes('a', { ok: true });
    r.b.onEv('captured', {});
    r.b.onLiveFrame({ sid: 's', data: 'AA' });
    expect(r.nui).toEqual([]);
    r.b.onOpen({});
    r.b.onRes('a1', { ok: true, data: 1 });
    r.b.onRes('a2', 'junk');
    r.b.onEv('captured', { x: 1 });
    r.b.onMedia('r', 0, 0, 10, 'video/webm', 'AAAA');
    r.b.onMedia('r', 'x', 0, 10, 'video/webm', 'AAAA');
    r.b.onLiveFrame({ sid: 's', data: 'AA', seq: 1 });
    r.b.onLiveFrame({ data: 'AA' });
    expect(r.nui.slice(1)).toEqual([
      { type: 'panel', ev: 'res', data: { rid: 'a1', result: { ok: true, data: 1 } } },
      { type: 'panel', ev: 'event', data: { name: 'captured', data: { x: 1 } } },
      { type: 'panel', ev: 'media', data: { rid: 'r', seq: 0, offset: 0, total: 10, mime: 'video/webm', data: 'AAAA' } },
      { type: 'panel', ev: 'lframe', data: { sid: 's', data: 'AA', seq: 1 } },
    ]);
  });
});

describe('panel presentation helpers', () => {
  it('groups entries by local day and keeps the order', () => {
    const at = (y: number, m: number, d: number, hh: number) => new Date(y, m, d, hh, 0, 0).toISOString();
    const items = [
      { id: 'a', time: at(2026, 11, 21, 23) },
      { id: 'b', time: at(2026, 11, 21, 1) },
      { id: 'c', time: at(2026, 11, 20, 12) },
      { id: 'd', time: at(2026, 11, 18, 9) },
      { id: 'x', time: 'garbage' },
    ];
    const g = groupByDay(items, (x) => x.time);
    expect(g.map((x) => x.key)).toEqual(['2026-12-21', '2026-12-20', '2026-12-18', 'unknown']);
    expect(g[0]!.items.map((x) => x.id)).toEqual(['a', 'b']);
    expect(groupByDay([], (x: { time: string }) => x.time)).toEqual([]);
    expect(dayKey(new Date(2026, 0, 5))).toBe('2027-01-05'.replace('2027', '2026'));
  });

  it('labels days: today, yesterday, then a long localised date', () => {
    const now = new Date(2026, 11, 21, 15, 0, 0);
    expect(dayLabel(new Date(2026, 11, 21, 0, 5), now, 'tr', 'Bugün', 'Dün')).toBe('Bugün');
    expect(dayLabel(new Date(2026, 11, 20, 23, 59), now, 'tr', 'Bugün', 'Dün')).toBe('Dün');
    expect(dayLabel(new Date(2026, 11, 18, 12), now, 'tr', 'Bugün', 'Dün')).toBe('18 Aralık Cuma');
    expect(dayLabel(new Date(2026, 11, 18, 12), now, 'en', 'Today', 'Yesterday')).toBe('Friday, December 18');
    // across a month boundary
    expect(dayLabel(new Date(2026, 11, 31, 12), new Date(2027, 0, 1, 8), 'tr', 'Bugün', 'Dün')).toBe('Dün');
  });

  it('formats the HH:MM clock', () => {
    expect(formatClock(new Date(2026, 11, 16, 7, 4).toISOString())).toBe('07:04');
    expect(formatClock('nope')).toBe('');
  });

  it('picks a stable avatar colour and initials', () => {
    expect(avatarColor('PlayerOne')).toBe(avatarColor('PlayerOne'));
    for (const n of ['', 'a', 'Player6208', 'Ahmet Çağlar', '😀']) expect(AVATAR_COLORS).toContain(avatarColor(n));
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(avatarColor)).size).toBeGreaterThan(3);
    expect(initials('PlayerOne')).toBe('PL');
    expect(initials('Ahmet Çağlar')).toBe('AÇ');
    expect(initials('  ~r~Bob  ')).toBe('BO');
    expect(initials('')).toBe('?');
    expect(initials('x')).toBe('X');
  });

  it('colour helpers', () => {
    expect(isHexColor('#228be6')).toBe(true);
    expect(isHexColor('#228be')).toBe(false);
    expect(isHexColor('red')).toBe(false);
    expect(isHexColor(5)).toBe(false);
    expect(hexToRgba('#228be6', 0.15)).toBe('rgba(34,139,230,0.15)');
    expect(hexToRgba('nonsense', 2)).toBe('rgba(34,139,230,1)');
  });

  it('ping tone thresholds', () => {
    expect(pingTone(-1)).toBe('none');
    expect(pingTone(NaN)).toBe('none');
    expect(pingTone(79)).toBe('green');
    expect(pingTone(80)).toBe('yellow');
    expect(pingTone(149)).toBe('yellow');
    expect(pingTone(150)).toBe('red');
  });

  it('keeps duration presets inside the limits', () => {
    expect(presetsUpTo([10, 30, 60, 300], 60)).toEqual([10, 30, 60]);
    expect(presetsUpTo([10, 30, 60, 300], 5)).toEqual([5]);
    expect(presetsUpTo([0, 5, 10], 0)).toEqual([0]);
    expect(presetsUpTo([10, 20, 30], 120)).toEqual([10, 20, 30]);
    expect(clampSeconds(500, 1, 30, 10)).toBe(30);
    expect(clampSeconds(0, 1, 30, 10)).toBe(1);
    expect(clampSeconds('abc', 1, 30, 10)).toBe(10);
    expect(clampSeconds('abc', 1, 5, 10)).toBe(5);
    expect(clampSeconds(7, 0, 0, 0)).toBe(0);
  });
});
