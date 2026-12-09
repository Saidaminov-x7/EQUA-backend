import { describe, expect, it } from 'vitest';
import { getRefreshTokenBlacklistKey } from './refresh-token-key';

describe('refresh token blacklist key', () => {
  it('stores only a one-way fingerprint in the Redis key', () => {
    const token = 'high-entropy-refresh-token-value';
    const key = getRefreshTokenBlacklistKey(token);

    expect(key).not.toContain(token);
    expect(key).toMatch(/^bl:sha256:[a-f0-9]{64}$/);
    expect(getRefreshTokenBlacklistKey(token)).toBe(key);
  });
});
