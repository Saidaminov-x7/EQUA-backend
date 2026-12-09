import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendTelegram2FACode } from '../telegram';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('environment-managed super admin Telegram routing', () => {
  it('sends each configured account its code to its own chat', async () => {
    vi.stubEnv('ADMIN_EMAIL', 'owner@example.test');
    vi.stubEnv('TELEGRAM_ADMIN_CHAT_ID', '111111111');
    vi.stubEnv('ADMIN_EMAIL_2', 'second@example.test');
    vi.stubEnv('TELEGRAM_ADMIN_CHAT_ID_2', '222222222');
    vi.stubEnv('TELEGRAM_TOKEN_2FA', 'test-token');
    const bodies: Array<{ chat_id: string; text: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as { chat_id: string; text: string });
      return { json: async () => ({ ok: true }) } as Response;
    }));
    const redis = { get: vi.fn(async () => '999999999') };

    await expect(sendTelegram2FACode(redis as never, '111222', 'OWNER@example.test')).resolves.toMatchObject({ success: true });
    await expect(sendTelegram2FACode(redis as never, '333444', 'second@example.test')).resolves.toMatchObject({ success: true });

    expect(bodies.map(({ chat_id }) => chat_id)).toEqual(['111111111', '222222222']);
    expect(redis.get).not.toHaveBeenCalled();
  });
});
