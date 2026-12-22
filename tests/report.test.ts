import { describe, expect, it } from 'vitest';
import { createReporter, cleanReportText } from '../src/server/report';
import type { CaptureResult, RequestCallback, RequestParams } from '../src/server/requests';
import { mergeConfig } from '../src/shared/config';
import type { ErrorCode } from '../src/shared/errors';
import { makeLog } from './server-harness';

const result = (kind: 'image' | 'replay'): CaptureResult => ({ id: kind, player: 1, kind, mime: 'x', bytes: 1, blank: false, placeholder: false, urls: [], targets: {} });

function setup(over: Record<string, unknown> = {}, script: (p: RequestParams) => [ErrorCode | null, CaptureResult?] = (p) => [null, result(p.kind as 'image')]) {
  const config = mergeConfig(
    { targets: { reports: { type: 'discord', webhook: 'https://discord.com/api/webhooks/1/x' } }, report: { enabled: true }, replay: { enabled: true }, ...over },
    () => '',
  ).config;
  let t = 1_000_000;
  const requests: RequestParams[] = [];
  const replies: { player: string; msg: string }[] = [];
  const { log } = makeLog();
  const reporter = createReporter({
    config,
    now: () => t,
    playerName: (p) => (p === '1' || p === '2' ? 'Player' + p : undefined),
    request: (p: RequestParams, cb: RequestCallback) => {
      requests.push(p);
      const [err, res] = script(p);
      cb(err, res);
    },
    reply: (player, msg) => replies.push({ player, msg }),
    log,
  });
  return { reporter, requests, replies, advance: (ms: number) => (t += ms), config };
}

describe('report', () => {
  it('report.flag false: no star', () => {
    const s = setup({ report: { enabled: true, flag: false } });
    s.reporter.report('1', 'x');
    expect(s.requests[0]).toMatchObject({ source: 'report', flagged: false });
  });

  it('takes a screenshot, then a replay, both flagged and sourced as report, reason = text', () => {
    const s = setup();
    let out: unknown;
    s.reporter.report(1, '  He is flying  \n around ', (e, o) => (out = [e, o]));
    expect(s.requests).toHaveLength(2);
    expect(s.requests[0]).toMatchObject({ player: '1', kind: 'image', targets: ['reports'], reason: 'He is flying around', source: 'report', flagged: true, by: { id: 1, name: 'Player1' } });
    expect(s.requests[1]).toMatchObject({ kind: 'replay', targets: ['reports'], source: 'report', flagged: true, options: { before: 30, after: 0 } });
    expect(out).toMatchObject([null, { screenshot: { kind: 'image' }, replay: { kind: 'replay' } }]);
    expect(s.replies).toEqual([{ player: '1', msg: expect.stringContaining('sent') }]);
  });

  it('replay seconds come from report.replaySeconds; screenshot:false skips the screenshot', () => {
    const s = setup({ report: { enabled: true, screenshot: false, replaySeconds: 45 } });
    s.reporter.report(1, 'x');
    expect(s.requests.map((r) => r.kind)).toEqual(['replay']);
    expect(s.requests[0]!.options).toMatchObject({ before: 45 });
  });

  it('no replay buffer on the client (replay_off) or replay disabled: screenshot only, still a success', () => {
    const off = setup({}, (p) => (p.kind === 'replay' ? ['replay_off'] : [null, result('image')]));
    let out: unknown;
    off.reporter.report(1, 'x', (e, o) => (out = [e, o]));
    expect(out).toMatchObject([null, { screenshot: {} }]);
    expect((out as [unknown, { replay?: unknown }])[1].replay).toBeUndefined();
    expect(off.replies[0]!.msg).toContain('sent');

    const disabled = setup({ replay: { enabled: false } });
    disabled.reporter.report(1, 'x');
    expect(disabled.requests.map((r) => r.kind)).toEqual(['image']);
  });

  it('when everything fails the player is told and may retry at once', () => {
    const s = setup({}, () => ['busy']);
    let err: unknown;
    s.reporter.report(1, 'x', (e) => (err = e));
    expect(err).toBe('busy');
    expect(s.replies[0]!.msg).toContain('could not be saved');
    expect(s.replies[0]!.msg).toContain('busy');
    s.reporter.report(1, 'again');
    expect(s.requests.length).toBeGreaterThan(2); // not blocked by the cooldown
  });

  it('cooldown per player after a success', () => {
    const s = setup({ report: { enabled: true, cooldownSeconds: 120 } });
    s.reporter.report(1, 'first');
    const n = s.requests.length;
    let err: unknown;
    s.advance(30_000);
    s.reporter.report(1, 'second', (e) => (err = e));
    expect(err).toBe('rate_limited');
    expect(s.requests).toHaveLength(n);
    expect(s.replies[s.replies.length - 1]!.msg).toContain('90 more seconds');
    s.reporter.report(2, 'other player');
    expect(s.requests.length).toBeGreaterThan(n);
    s.advance(91_000);
    s.reporter.report(1, 'third');
    expect(s.requests.length).toBeGreaterThan(n + 2);
  });

  it('disabled, empty text, unknown player', () => {
    const off = setup({ report: { enabled: false } });
    let err: unknown;
    off.reporter.report(1, 'x', (e) => (err = e));
    expect(err).toBe('unsupported');
    expect(off.requests).toHaveLength(0);
    const s = setup();
    s.reporter.report(1, '   ', (e) => (err = e));
    expect(err).toBe('bad_request');
    expect(s.replies[0]!.msg).toBe('Usage: /report <what happened>');
    s.reporter.report(99, 'x', (e) => (err = e));
    expect(err).toBe('player_dropped');
    expect(s.requests).toHaveLength(0);
  });

  it('replies are localized', () => {
    const s = setup({ locale: 'tr' });
    s.reporter.report(1, 'x');
    expect(s.replies[0]!.msg).toContain('iletildi');
  });

  it('a throwing callback is contained; no usable targets fall back to disk', () => {
    const s = setup({ report: { enabled: true, targets: ['nope'] } });
    expect(() =>
      s.reporter.report(1, 'x', () => {
        throw new Error('boom');
      }),
    ).not.toThrow();
    expect(s.requests[0]!.targets).toEqual(['disk']);
  });

  it('cleanReportText strips control characters and caps the length', () => {
    expect(cleanReportText('a\u0000b\tc\nd')).toBe('a b c d');
    expect(cleanReportText('x'.repeat(900))).toHaveLength(500);
    expect(cleanReportText(undefined)).toBe('');
  });
});
