import { describe, expect, it } from 'vitest';
import * as nodePath from 'node:path';
import { createApi, describeResult } from '../src/server/api';
import { PNG, flush, makeHarness } from './server-harness';

const root = nodePath.resolve('/srv/res/fxshot-captures');

function setup(cfg: Record<string, unknown> = {}) {
  const h = makeHarness({}, cfg);
  const api = createApi({ manager: h.manager, config: h.config, compatRoot: root, log: { info() {}, warn: (m) => h.lines.push('W ' + m), error: () => {} } });
  const finish = async (player = 0) => {
    const png = PNG();
    const tk = h.sent[player]!.payload.upload.token;
    h.manager.accept(tk, { i: 0, n: 1, size: png.length, mime: 'image/png', meta: { width: 100, height: 50 } }, png);
    await flush();
  };
  return { h, api, finish };
}

describe('compat requestClientScreenshot', () => {
  it('no fileName: callback target, cb(false, dataUri); default options encoding jpg q 0.92', async () => {
    const { h, api, finish } = setup();
    const calls: unknown[][] = [];
    api.requestClientScreenshot(1, { encoding: 'png' }, (...a: unknown[]) => calls.push(a));
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'png', quality: 0.92 });
    await finish();
    expect(calls).toEqual([[false, 'data:image/png;base64,AAAA']]);
    expect(h.delivered[0]!.targets).toEqual(['callback']);
  });

  it('options omitted: (player, cb) shifts', async () => {
    const { h, api, finish } = setup();
    const calls: unknown[][] = [];
    api.requestClientScreenshot('2', (...a: unknown[]) => calls.push(a));
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'jpg', quality: 0.92 });
    await finish();
    expect(calls[0]![0]).toBe(false);
  });

  it('fileName: saved inside the root, overwrite allowed, data is the resolved path', async () => {
    const { h, api, finish } = setup();
    const calls: unknown[][] = [];
    api.requestClientScreenshot(1, { fileName: 'sub/a.png' }, (...a: unknown[]) => calls.push(a));
    await finish();
    expect(h.delivered[0]!.targets).toEqual(['disk']);
    expect(h.delivered[0]!.cap.diskPath).toBe(nodePath.resolve(root, 'sub', 'a.png'));
    expect(calls).toEqual([[false, '/saved/' + h.delivered[0]!.cap.id + '.png']]);
  });

  it('rejects traversal, absolute paths and bad extensions without contacting the client', () => {
    const { h, api } = setup();
    const errs: unknown[] = [];
    for (const f of ['../evil.png', 'a/../../evil.png', '/etc/x.png', 'C:\\x.png', 'x.exe', 'noext', 'a\0b.png']) {
      api.requestClientScreenshot(1, { fileName: f }, (e: unknown) => errs.push(e));
    }
    expect(errs).toEqual(Array(7).fill('bad_request'));
    expect(h.sent).toHaveLength(0);
    expect(h.lines.some((l) => l.includes('fileName rejected'))).toBe(true);
  });

  it('errors reach the callback as a code string', () => {
    const { h, api } = setup();
    let e: unknown;
    api.requestClientScreenshot(99, {}, (x: unknown) => (e = x));
    expect(e).toBe('player_dropped');
    expect(h.sent).toHaveLength(0);
  });

  it('a throwing Lua callback is contained', async () => {
    const { api, finish } = setup();
    api.requestClientScreenshot(1, {}, () => {
      throw new Error('lua');
    });
    await finish();
  });

  it('non-function callback is tolerated', () => {
    const { api } = setup();
    expect(() => api.requestClientScreenshot(1, {}, undefined)).not.toThrow();
  });
});

describe('new API', () => {
  it('requestScreenshot defaults to disk and returns a result object', async () => {
    const { h, api, finish } = setup();
    const calls: unknown[][] = [];
    api.requestScreenshot(1, { reason: 'report', encoding: 'webp' }, (...a: unknown[]) => calls.push(a));
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'webp' });
    await finish();
    expect(h.delivered[0]!.targets).toEqual(['disk']);
    expect(h.delivered[0]!.cap.reason).toBe('report');
    const [err, res] = calls[0] as [unknown, any];
    expect(err).toBeNull();
    expect(res).toMatchObject({ kind: 'image', player: 1, width: 100, height: 50, mime: 'image/png' });
    expect(res.path).toBeTruthy();
  });

  it('target arrays, named targets and discord.webhook / content', async () => {
    const { h, api, finish } = setup();
    api.requestScreenshot(1, { target: ['callback', 'archive'], discord: { webhook: 'reports', content: 'hi' } }, () => {});
    await finish();
    expect(h.delivered[0]!.targets).toEqual(['callback', 'archive', 'reports']);
    expect(h.delivered[0]!.cap.discordContent).toBe('hi');
  });

  it('unknown target => bad_request', () => {
    const { api } = setup();
    let e: unknown;
    api.requestScreenshot(1, { target: 'nope' }, (x: unknown) => (e = x));
    expect(e).toBe('bad_request');
  });

  it('requestClip builds video options and applies limits', () => {
    const { h, api } = setup();
    api.requestClip(1, { duration: 999, fps: 60, target: 'disk' }, () => {});
    const p = h.sent[0]!.payload;
    expect(p.kind).toBe('video');
    expect(p.opts).toMatchObject({ duration: h.config.maxClipSeconds, fps: 60 });
  });

  it('(player, cb) without options works', () => {
    const { h, api } = setup();
    api.requestScreenshot(1, () => {});
    expect(h.sent).toHaveLength(1);
  });
});

describe('describeResult', () => {
  it('formats success and failure lines', () => {
    expect(describeResult('player 1', 'busy')).toBe('player 1: failed (busy)');
    const line = describeResult('player 1', null, {
      id: 'a', player: 1, kind: 'image', mime: 'image/png', bytes: 2048, width: 100, height: 50, blank: true, placeholder: false, urls: [],
      targets: { disk: { ok: true, path: '/x/y.png' }, reports: { ok: false, error: 'too_large' } },
    });
    expect(line).toContain('2 KB 100x50 [blank frame]');
    expect(line).toContain('disk ok /x/y.png');
    expect(line).toContain('reports failed (too_large)');
  });
});

describe('new API image defaults', () => {
  it('requestScreenshot uses config.defaultImage unless the caller sets encoding/quality', () => {
    const { h, api } = setup();
    api.requestScreenshot(1, {}, () => {});
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'png' });
    api.requestScreenshot(2, { encoding: 'jpg', quality: 0.8 }, () => {});
    expect(h.sent[1]!.payload.opts).toMatchObject({ encoding: 'jpg', quality: 0.8 });
  });
  it('follows a configured default', () => {
    const { h, api } = setup({ defaultImage: { encoding: 'webp', quality: 0.95 } });
    api.requestScreenshot(1, {}, () => {});
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'webp', quality: 0.95 });
  });
});

describe('quality option', () => {
  it('image quality without encoding uses jpg (png for max); video quality is normalized', () => {
    const { h, api } = setup();
    api.requestScreenshot(1, { quality: 'medium' }, () => {});
    expect(h.sent[0]!.payload.opts).toMatchObject({ encoding: 'jpg', quality: 0.8 });
    api.requestScreenshot(2, { quality: 'max' }, () => {});
    expect(h.sent[1]!.payload.opts).toMatchObject({ encoding: 'png' });
    api.requestClip(3, { quality: 'low' }, () => {});
    expect(h.sent[2]!.payload.opts).toMatchObject({ quality: 0.25 });
  });
});

