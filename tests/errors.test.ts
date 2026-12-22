import { describe, it, expect } from 'vitest';
import { ERROR_CODES, isErrorCode, toErrorCode } from '../src/shared/errors';

describe('errors', () => {
  it('has the contract codes', () => {
    expect([...ERROR_CODES].sort()).toEqual(
      ['timeout', 'too_large', 'rate_limited', 'busy', 'capture_failed', 'capture_unavailable', 'upload_failed', 'bad_request', 'player_dropped', 'unsupported', 'target_failed', 'replay_off', 'forbidden'].sort(),
    );
  });
  it('guards', () => {
    expect(isErrorCode('busy')).toBe(true);
    expect(isErrorCode('nope')).toBe(false);
    expect(isErrorCode(5)).toBe(false);
    expect(toErrorCode('nope')).toBe('capture_failed');
    expect(toErrorCode('nope', 'busy')).toBe('busy');
    expect(toErrorCode('timeout')).toBe('timeout');
  });
});
