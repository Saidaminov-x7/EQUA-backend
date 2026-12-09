import { describe, expect, it } from 'vitest';
import { createCorsOriginAllowlist, isCorsOriginAllowed, isTrustedCookieOrigin } from './cors-origins';

describe('CORS origin allowlist', () => {
  const origins = createCorsOriginAllowlist(['https://admin.TODO_DOMAIN']);

  it('allows explicitly trusted production storefront origins and configured admin origins', () => {
    expect(isCorsOriginAllowed('https://admin.TODO_DOMAIN', origins)).toBe(true);
    expect(isCorsOriginAllowed('https://TODO_DOMAIN', origins)).toBe(true);
    expect(isCorsOriginAllowed('https://admin.TODO_DOMAIN', origins)).toBe(true);
    expect(isCorsOriginAllowed(undefined, origins)).toBe(true);
  });

  it('does not broaden the allowlist to arbitrary Vercel previews or lookalikes', () => {
    expect(isCorsOriginAllowed('https://preview.example.test', origins)).toBe(false);
    expect(isCorsOriginAllowed('https://example.test.attacker.example', origins)).toBe(false);
  });

  it('requires an explicit allowlisted origin for cookie-authenticated requests', () => {
    expect(isTrustedCookieOrigin(undefined, origins)).toBe(false);
    expect(isTrustedCookieOrigin('https://attacker.example', origins)).toBe(false);
    expect(isTrustedCookieOrigin('https://TODO_DOMAIN', origins)).toBe(true);
  });
});
