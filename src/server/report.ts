// Player report command (DESIGN 9.8): screenshot + replay, sent to `report.targets`, flagged in the catalog with `report.flag`.
import type { Config } from '../shared/config';
import type { ErrorCode } from '../shared/errors';
import { t } from '../shared/messages';
import { applyImageDefaults } from '../shared/options';
import type { CaptureResult, RequestCallback, RequestParams } from './requests';
import type { Logger } from './targets';

export interface ReporterDeps {
  config: Config;
  now: () => number;
  playerName: (player: string) => string | undefined;
  request: (p: RequestParams, cb: RequestCallback) => void;
  /** chat message to the reporting player */
  reply: (player: string, msg: string) => void;
  log: Logger;
}

export interface ReportOutcome {
  screenshot?: CaptureResult;
  replay?: CaptureResult;
}

const MAX_TEXT = 500;

/** Control characters out, whitespace collapsed, shortened. */
export function cleanReportText(text: unknown): string {
  // eslint-disable-next-line no-control-regex
  return Array.from(String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT).join('');
}

export function createReporter(deps: ReporterDeps) {
  const lastAt = new Map<string, number>();
  const { config } = deps;
  const loc = config.locale;

  /** `report(player, text, cb?)`: cb(err, { screenshot?, replay? }); err is null if at least one capture was stored. */
  function report(player: unknown, text: unknown, cb?: (err: ErrorCode | null, out?: ReportOutcome) => void): void {
    const id = String(player);
    const done = (err: ErrorCode | null, out?: ReportOutcome) => {
      try {
        if (typeof cb === 'function') cb(err, out);
      } catch (e) {
        deps.log.error(`report callback threw: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
    if (!config.report.enabled) {
      deps.reply(id, t(loc, 'report.disabled'));
      return done('unsupported');
    }
    const name = deps.playerName(id);
    if (!name) return done('player_dropped');
    const reason = cleanReportText(text);
    if (reason === '') {
      deps.reply(id, t(loc, 'report.empty', { cmd: config.report.command }));
      return done('bad_request');
    }
    const now = deps.now();
    const prev = lastAt.get(id);
    const waitMs = prev === undefined ? 0 : prev + config.report.cooldownSeconds * 1000 - now;
    if (waitMs > 0) {
      deps.reply(id, t(loc, 'report.cooldown', { s: Math.ceil(waitMs / 1000) }));
      return done('rate_limited');
    }
    lastAt.set(id, now);

    const targets = config.report.targets.length > 0 ? config.report.targets : ['disk'];
    const common = { player: id, targets, reason, source: 'report' as const, flagged: config.report.flag, by: { id: Number(id), name } };
    const out: ReportOutcome = {};
    let firstErr: ErrorCode | null = null;

    const finish = () => {
      const ok = out.screenshot !== undefined || out.replay !== undefined;
      if (ok) {
        deps.reply(id, t(loc, 'report.sent'));
        return done(null, out);
      }
      lastAt.delete(id); // nothing was stored: the player may try again at once
      deps.reply(id, t(loc, 'report.failed', { err: firstErr ?? 'capture_failed' }));
      done(firstErr ?? 'capture_failed', out);
    };

    const stepReplay = () => {
      if (!config.replay.enabled) return finish();
      deps.request(
        { ...common, kind: 'replay', options: { before: config.report.replaySeconds, after: 0 } },
        (err, result) => {
          if (!err && result) out.replay = result;
          else if (err === 'replay_off') {
            /* the player's buffer is not running: the screenshot has to do */
          } else firstErr ??= err;
          finish();
        },
      );
    };

    if (config.report.screenshot) {
      deps.request({ ...common, kind: 'image', options: applyImageDefaults({}, config.defaultImage) }, (err, result) => {
        if (!err && result) out.screenshot = result;
        else firstErr ??= err;
        stepReplay();
      });
    } else {
      stepReplay();
    }
  }

  return { report };
}
