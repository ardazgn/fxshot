export const ERROR_CODES = [
  'timeout',
  'too_large',
  'rate_limited',
  'busy',
  'capture_failed',
  'capture_unavailable',
  'upload_failed',
  'bad_request',
  'player_dropped',
  'unsupported',
  'target_failed',
  /** 9.3 the player's replay buffer is not running */
  'replay_off',
  /** 9.6 the admin lacks the ACE for this panel op */
  'forbidden',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** Returns `value` if it is a known error code, otherwise `fallback`. */
export function toErrorCode(value: unknown, fallback: ErrorCode = 'capture_failed'): ErrorCode {
  return isErrorCode(value) ? value : fallback;
}
