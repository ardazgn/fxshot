// Argument parsing for /fxshot and /fxclip. Pure, so it is unit tested.
//
// After the player id the arguments may come in any order:
//   a plain number   -> clip seconds (fxclip only)
//   <n>mb / <n>kb    -> size cap (maxBytes; fxclip only)
//   low|medium|high|max -> quality
//   anything else    -> target name
// /fxreplay <id> [before] [after] [target...]: the first number is `before`, the second `after`; every other word is a target.
// The old positional forms (`/fxshot 1 disk`, `/fxclip 1 10 disk`) still mean the same.

import { parseSize } from '../shared/size';

export interface CommandArgs {
  player: string;
  target: string;
  /** replay: every target word (`target` is the first one) */
  targets?: string[];
  /** replay: seconds before the request */
  before?: number;
  /** replay: seconds after the request */
  after?: number;
  duration?: number;
  quality?: string;
  maxBytes?: number;
}

const PRESETS = new Set(['low', 'medium', 'high', 'max']);

export { parseSize };

export function parseCommandArgs(
  kind: 'image' | 'video' | 'replay',
  args: string[],
  defaultTarget: string,
): { ok: true; args: CommandArgs } | { ok: false; error: string } {
  const [player, ...rest] = args;
  if (!player || !/^\d+$/.test(player)) return { ok: false, error: 'player id missing' };
  const out: CommandArgs = { player, target: defaultTarget };
  if (kind === 'replay') return parseReplay(out, rest);
  let targetSet = false;
  for (const raw of rest) {
    const a = raw.trim();
    if (a === '') continue;
    const lower = a.toLowerCase();
    if (PRESETS.has(lower)) {
      if (out.quality !== undefined) return { ok: false, error: `quality given twice (${a})` };
      out.quality = lower;
      continue;
    }
    if (kind === 'video' && /^\d+(\.\d+)?$/.test(a)) {
      if (out.duration !== undefined) return { ok: false, error: `seconds given twice (${a})` };
      out.duration = Number(a);
      continue;
    }
    const size = parseSize(a);
    if (size !== null) {
      if (kind !== 'video') return { ok: false, error: 'a size limit only applies to clips' };
      if (out.maxBytes !== undefined) return { ok: false, error: `size given twice (${a})` };
      out.maxBytes = size;
      continue;
    }
    if (targetSet) return { ok: false, error: `unexpected argument "${a}"` };
    out.target = a;
    targetSet = true;
  }
  return { ok: true, args: out };
}

function parseReplay(out: CommandArgs, rest: string[]): { ok: true; args: CommandArgs } | { ok: false; error: string } {
  const targets: string[] = [];
  for (const raw of rest) {
    const a = raw.trim();
    if (a === '') continue;
    if (/^\d+(\.\d+)?$/.test(a)) {
      if (out.before === undefined) out.before = Number(a);
      else if (out.after === undefined) out.after = Number(a);
      else return { ok: false, error: `unexpected number "${a}"` };
      continue;
    }
    if (PRESETS.has(a.toLowerCase()) || parseSize(a) !== null) return { ok: false, error: `"${a}" does not apply to a replay` };
    if (!targets.includes(a)) targets.push(a);
  }
  if (targets.length > 0) {
    out.targets = targets;
    out.target = targets[0]!;
  }
  return { ok: true, args: out };
}
