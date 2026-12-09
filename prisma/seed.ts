/** Development-only idempotent EQUA admin seed. */
import { PrismaClient, Role, AdminRole } from '@prisma/client';
import argon2 from 'argon2';
import { passwordValidation } from '../apps/api/src/modules/auth/schemas';
import { normalizeUzbekPhone } from '../apps/api/src/modules/auth/phone';

const prisma = new PrismaClient();
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Development seed is disabled in production');
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const phone = process.env.SEED_ADMIN_PHONE ? normalizeUzbekPhone(process.env.SEED_ADMIN_PHONE) : null;
  if (!email || !password || !phone) throw new Error('Set SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD, and SEED_ADMIN_PHONE');
  passwordValidation.parse(password);
  const passwordHash = await argon2.hash(password);
  await prisma.user.upsert({
    where: { email },
    update: { role: Role.ADMIN, adminRole: AdminRole.SUPER_ADMIN, passwordHash, isBlocked: false },
    create: { email, phone, passwordHash, name: 'EQUA Administrator', role: Role.ADMIN, adminRole: AdminRole.SUPER_ADMIN },
  });
  await prisma.siteSettings.upsert({ where: { id: 'singleton' }, update: {}, create: { id: 'singleton', siteName: 'EQUA' } });
  console.log('EQUA development seed completed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
