import { createHash } from 'node:crypto';

export function getRefreshTokenBlacklistKey(refreshToken: string): string {
  const fingerprint = createHash('sha256').update(refreshToken).digest('hex');
  return `bl:sha256:${fingerprint}`;
}
