import argon2 from 'argon2';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEnvironmentSuperAdminAccounts, syncEnvironmentSuperAdmins } from '../super-admins';

afterEach(() => vi.unstubAllEnvs());

describe('environment-managed super admins', () => {
  it('allows email and password bootstrap without Telegram integration', () => {
    expect(getEnvironmentSuperAdminAccounts({
      ADMIN_EMAIL: 'owner@example.test',
      ADMIN_PASSWORD: 'PrimaryPass123',
    })).toEqual([{
      slot: 1, email: 'owner@example.test', password: 'PrimaryPass123', chatId: null,
      name: 'Администратор EQUA', phone: '+998900000001',
    }]);
  });
  it('normalizes the two configured accounts and keeps their Telegram recipients separate', () => {
    expect(getEnvironmentSuperAdminAccounts({
      ADMIN_EMAIL: 'Owner@Example.test ',
      ADMIN_PASSWORD: 'PrimaryPass123',
      TELEGRAM_ADMIN_CHAT_ID: '111111111',
      ADMIN_EMAIL_2: 'Second@Example.test ',
      ADMIN_PASSWORD_2: 'SecondaryPass123',
      TELEGRAM_ADMIN_CHAT_ID_2: '222222222',
    })).toEqual([
      { slot: 1, email: 'owner@example.test', password: 'PrimaryPass123', chatId: '111111111', name: 'Администратор EQUA', phone: '+998900000001' },
      { slot: 2, email: 'second@example.test', password: 'SecondaryPass123', chatId: '222222222', name: 'Второй администратор EQUA', phone: '+998900000002' },
    ]);
  });

  it('rejects a partially configured second super admin', () => {
    expect(() => getEnvironmentSuperAdminAccounts({
      ADMIN_EMAIL: 'owner@example.test',
      ADMIN_PASSWORD: 'PrimaryPass123',
      ADMIN_EMAIL_2: 'second@example.test',
      ADMIN_PASSWORD_2: 'SecondaryPass123',
    })).toThrow(/ADMIN_EMAIL_2, ADMIN_PASSWORD_2, and TELEGRAM_ADMIN_CHAT_ID_2/);
  });

  it('synchronizes only configured super admins and demotes unconfigured super-admin records', async () => {
    const transaction = {
      user: {
        upsert: vi.fn(async (_args: unknown) => ({})),
        updateMany: vi.fn(async () => ({ count: 0 })),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (operation: (tx: typeof transaction) => Promise<unknown>) => operation(transaction)),
    };

    await syncEnvironmentSuperAdmins(prisma as never, {
      ADMIN_EMAIL: 'owner@example.test',
      ADMIN_PASSWORD: 'PrimaryPass123',
      TELEGRAM_ADMIN_CHAT_ID: '111111111',
      ADMIN_EMAIL_2: 'second@example.test',
      ADMIN_PASSWORD_2: 'SecondaryPass123',
      TELEGRAM_ADMIN_CHAT_ID_2: '222222222',
    });

    expect(transaction.user.upsert).toHaveBeenCalledTimes(2);
    const firstCall = transaction.user.upsert.mock.calls[0][0] as { where: { email: string }; update: { adminRole: string; passwordHash: string } };
    const secondCall = transaction.user.upsert.mock.calls[1][0] as { where: { email: string }; update: { adminRole: string; passwordHash: string } };
    expect(firstCall.where.email).toBe('owner@example.test');
    expect(firstCall.update.adminRole).toBe('SUPER_ADMIN');
    expect(await argon2.verify(firstCall.update.passwordHash, 'PrimaryPass123')).toBe(true);
    expect(secondCall.where.email).toBe('second@example.test');
    expect(secondCall.update.adminRole).toBe('SUPER_ADMIN');
    expect(await argon2.verify(secondCall.update.passwordHash, 'SecondaryPass123')).toBe(true);
    expect(transaction.user.updateMany).toHaveBeenCalledTimes(2);
  });
});
