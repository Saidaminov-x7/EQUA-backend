import { describe, expect, it } from 'vitest';
import { featureFlags } from './feature-flags';

describe('personal OS capabilities', () => {
  it('exposes only active generic integrations', () => {
    expect(Object.keys(featureFlags.capabilities()).sort()).toEqual(['n8n', 'smsVerification']);
    expect(typeof featureFlags.isEnabled('N8N')).toBe('boolean');
    expect(typeof featureFlags.isEnabled('SMS_VERIFICATION')).toBe('boolean');
  });
});
