import argon2 from 'argon2';
import type { PrismaClient } from '@prisma/client';

export interface EnvironmentSuperAdmin {
  slot: 1 | 2;
  email: string;
  password: string;
  chatId: string;
  name: string;
  phone: string;
}

type SuperAdminEnvironment = Record<string, string | undefined>;

export function getEnvironmentSuperAdminAccounts(env: SuperAdminEnvironment = process.env): EnvironmentSuperAdmin[] {
  const primaryEmail = env.ADMIN_EMAIL?.trim().toLowerCase();
  const primaryPassword = env.ADMIN_PASSWORD?.trim();
  const secondaryValues = [env.ADMIN_EMAIL_2, env.ADMIN_PASSWORD_2, env.TELEGRAM_ADMIN_CHAT_ID_2];
  const hasSecondary = secondaryValues.some((value) => Boolean(value?.trim()));

  if (Boolean(primaryEmail) !== Boolean(primaryPassword)) {
    throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be configured together');
  }
  if (hasSecondary && secondaryValues.some((value) => !value?.trim())) {
    throw new Error('ADMIN_EMAIL_2, ADMIN_PASSWORD_2, and TELEGRAM_ADMIN_CHAT_ID_2 must be configured together');
  }
  if (!primaryEmail || !primaryPassword) return [];
  if (!env.TELEGRAM_ADMIN_CHAT_ID?.trim()) throw new Error('TELEGRAM_ADMIN_CHAT_ID is required with ADMIN_EMAIL and ADMIN_PASSWORD');

  const accounts: EnvironmentSuperAdmin[] = [{
    slot: 1,
    email: primaryEmail,
    password: primaryPassword,
    chatId: env.TELEGRAM_ADMIN_CHAT_ID.trim(),
    name: env.ADMIN_NAME?.trim() || 'Администратор EQUA',
    phone: env.ADMIN_PHONE?.trim() || '+998900000001',
  }];
  if (hasSecondary) {
    const email = env.ADMIN_EMAIL_2!.trim().toLowerCase();
    const chatId = env.TELEGRAM_ADMIN_CHAT_ID_2!.trim();
    if (email === primaryEmail) throw new Error('Primary and secondary admin emails must be different');
    if (chatId === accounts[0].chatId) throw new Error('Primary and secondary admin Telegram chat IDs must be different');
    accounts.push({
      slot: 2,
      email,
      password: env.ADMIN_PASSWORD_2!.trim(),
      chatId,
      name: env.ADMIN_NAME_2?.trim() || 'Второй администратор EQUA',
      phone: env.ADMIN_PHONE_2?.trim() || '+998900000002',
    });
  }
  return accounts;
}

export async function syncEnvironmentSuperAdmins(prisma: PrismaClient, env: SuperAdminEnvironment = process.env): Promise<number> {
  const accounts = getEnvironmentSuperAdminAccounts(env);
  if (!accounts.length) return 0;

  await prisma.$transaction(async (tx) => {
    const managedEmails = accounts.map(({ email }) => email);
    for (const account of accounts) {
      const passwordHash = await argon2.hash(account.password);
      await tx.user.upsert({
        where: { email: account.email },
        update: { passwordHash, phone: account.phone, name: account.name, role: 'ADMIN', adminRole: 'SUPER_ADMIN', isBlocked: false, isDeleted: false },
        create: {
          email: account.email,
          phone: account.phone,
          passwordHash,
          name: account.name,
          role: 'ADMIN',
          adminRole: 'SUPER_ADMIN',
          verified: true,
        },
      });
    }
    await tx.user.updateMany({
      where: { adminRole: 'SUPER_ADMIN', email: { notIn: managedEmails } },
      data: { adminRole: 'ADMIN', role: 'ADMIN' },
    });
    await tx.user.updateMany({
      where: { role: 'ADMIN', adminRole: null, email: { notIn: managedEmails } },
      data: { role: 'USER' },
    });
  });
  return accounts.length;
}
