import { describe, expect, it } from 'vitest';
import type { Event } from '@sentry/node';
import { sanitizeSentryEvent } from './sentry';

describe('Sentry event privacy filter', () => {
  it('removes request, user, extras, breadcrumbs and user context', () => {
    const event = {
      message: 'Unexpected server error',
      logentry: { message: 'Unexpected server error with password=hunter2', formatted: 'Unexpected server error with password=hunter2', params: ['hunter2'] },
      exception: { values: [{ type: 'Error', value: 'refreshToken=secret-value' }] },
      user: { email: 'customer@example.test', id: 'user-id' },
      request: {
        url: 'https://api.example.test/orders?token=secret',
        headers: { authorization: 'Bearer secret', cookie: 'refresh=secret' },
        data: { cardNumber: '4111111111111111' },
      },
      extra: { refreshToken: 'secret' },
      breadcrumbs: [{ category: 'http', message: 'request with credentials' }],
      contexts: { user: { email: 'customer@example.test' }, runtime: { name: 'node' } },
    };

    const result = sanitizeSentryEvent(event as Event);

    expect(result).not.toHaveProperty('user');
    expect(result).not.toHaveProperty('request');
    expect(result).not.toHaveProperty('extra');
    expect(result).not.toHaveProperty('breadcrumbs');
    expect(result.message).toBe('Application error');
    expect(result.logentry).toEqual({ message: 'Application error' });
    expect(result.exception?.values?.[0]).toMatchObject({ type: 'Error', value: '[redacted]' });
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(JSON.stringify(result)).not.toContain('secret-value');
    expect(result.contexts).not.toHaveProperty('user');
    expect(result.contexts).toHaveProperty('runtime', { name: 'node' });
  });
});
