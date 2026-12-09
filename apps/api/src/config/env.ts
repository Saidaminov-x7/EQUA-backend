import 'dotenv/config';
import { isIP } from 'node:net';
import { z } from 'zod';
import { isDeniedRefreshSecret } from './secret-validation';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  RAILWAY_ENVIRONMENT_ID: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  TRUST_PROXY_ADDRESSES: z.string().default('').transform((value) => value.split(',').map((entry) => entry.trim()).filter(Boolean)),
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL URL'),
  REDIS_URL: z.string().url('REDIS_URL must be a valid Redis URL'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  REFRESH_SECRET: z.string().min(32, 'REFRESH_SECRET must be at least 32 characters'),
  TOTP_ENCRYPTION_KEY: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().regex(/^[0-9a-fA-F]{64}$/).optional()),
  ADMIN_EMAIL: z.string().trim().email().optional(),
  ADMIN_PASSWORD: z.string().trim().min(8).optional(),
  ADMIN_EMAIL_2: z.string().trim().email().optional(),
  ADMIN_PASSWORD_2: z.string().trim().min(8).optional(),
  TELEGRAM_TOKEN_2FA: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_ADMIN_CHAT_ID: z.string().optional(),
  TELEGRAM_ADMIN_CHAT_ID_2: z.string().trim().min(1).optional(),
  TELEGRAM_MINI_APP_BOT_TOKEN: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  EQUA_FRONTEND_TELEMETRY_TOKEN: z.preprocess((value) => typeof value === 'string' ? (value.trim() || undefined) : value, z.string().regex(/^[a-f0-9]{64}$/i).optional()),
  PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().min(1).default('http://localhost:3000').transform((value) => value.split(',').map((entry) => entry.trim()).filter(Boolean)).refine((origins) => origins.length > 0 && origins.every((origin) => {
    try { return origin !== '*' && new URL(origin).origin === origin; } catch { return false; }
  }), 'CORS_ORIGINS must contain explicit origins without paths or wildcards'),
  OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
  FEATURE_N8N: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  N8N_WEBHOOK_URL: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().url().optional()),
  N8N_WEBHOOK_SECRET: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().min(32).optional()),
  FEATURE_SMS_VERIFICATION: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  SMS_API_URL: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().url().optional()),
  SMS_API_TOKEN: z.string().optional(),
  SMS_SENDER: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  STORAGE_PATH: z.string().default('/tmp/uploads'),
  MAX_FILE_SIZE: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  CLOUDINARY_FOLDER: z.string().default('equa/media'),
  RESEND_API_KEY: z.string().optional(),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),
}).superRefine((values, context) => {
  if (Boolean(values.ADMIN_EMAIL) !== Boolean(values.ADMIN_PASSWORD)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['ADMIN_EMAIL'], message: 'ADMIN_EMAIL and ADMIN_PASSWORD must be configured together' });
  }
  const secondary = Boolean(values.ADMIN_EMAIL_2 || values.ADMIN_PASSWORD_2 || values.TELEGRAM_ADMIN_CHAT_ID_2);
  if (secondary && !(values.ADMIN_EMAIL_2 && values.ADMIN_PASSWORD_2 && values.TELEGRAM_ADMIN_CHAT_ID_2)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['ADMIN_EMAIL_2'], message: 'Secondary admin credentials must be configured together' });
  }
  if (values.ADMIN_EMAIL && !values.TELEGRAM_ADMIN_CHAT_ID) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['TELEGRAM_ADMIN_CHAT_ID'], message: 'TELEGRAM_ADMIN_CHAT_ID is required with ADMIN_EMAIL and ADMIN_PASSWORD' });
  }
  if (values.ADMIN_EMAIL && values.ADMIN_EMAIL_2 && values.ADMIN_EMAIL.trim().toLowerCase() === values.ADMIN_EMAIL_2.trim().toLowerCase()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['ADMIN_EMAIL_2'], message: 'Admin emails must be different' });
  }
  if (values.TELEGRAM_ADMIN_CHAT_ID && values.TELEGRAM_ADMIN_CHAT_ID_2 && values.TELEGRAM_ADMIN_CHAT_ID.trim() === values.TELEGRAM_ADMIN_CHAT_ID_2.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['TELEGRAM_ADMIN_CHAT_ID_2'], message: 'Admin Telegram chat IDs must be different' });
  }
  for (const entry of values.TRUST_PROXY_ADDRESSES) {
    const slash = entry.indexOf('/');
    const address = slash === -1 ? entry : entry.slice(0, slash);
    const prefix = slash === -1 ? undefined : entry.slice(slash + 1);
    const family = isIP(address);
    const prefixValue = prefix === undefined ? undefined : Number(prefix);
    if (family === 0 || (prefix !== undefined && (!/^\d+$/.test(prefix) || !prefixValue || prefixValue > (family === 4 ? 32 : 128))) || entry.indexOf('/', slash + 1) !== -1) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['TRUST_PROXY_ADDRESSES'], message: 'TRUST_PROXY_ADDRESSES must contain IP addresses or valid CIDRs' });
    }
  }
  if (values.NODE_ENV !== 'production') return;
  if (new URL(values.PUBLIC_SITE_URL).protocol !== 'https:') context.addIssue({ code: z.ZodIssueCode.custom, path: ['PUBLIC_SITE_URL'], message: 'PUBLIC_SITE_URL must use HTTPS in production' });
  for (const [key, endpoint] of [['SMS_API_URL', values.SMS_API_URL]] as const) {
    if (endpoint && new URL(endpoint).protocol !== 'https:') context.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: `${key} must use HTTPS in production` });
  }
  if (values.N8N_WEBHOOK_URL) {
    const endpoint = new URL(values.N8N_WEBHOOK_URL);
    if ((endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && endpoint.hostname.endsWith('.railway.internal'))) || endpoint.username || endpoint.password) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['N8N_WEBHOOK_URL'], message: 'N8N_WEBHOOK_URL must be HTTPS or Railway private networking without embedded credentials' });
    }
  }
});

function parseConfig() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const errors = result.error.issues.map((issue) => `  • ${issue.path.join('.')}: ${issue.message}`).join('\n');
    console.error('Invalid environment configuration:\n' + errors);
    process.exit(1);
  }
  const parsed = result.data;
  if (/^your_jwt_secret(?:_|$)/i.test(parsed.JWT_SECRET)) throw new Error('FATAL: JWT_SECRET uses a placeholder value');
  if (isDeniedRefreshSecret(parsed.REFRESH_SECRET)) throw new Error('FATAL: REFRESH_SECRET uses a denied placeholder value');
  if (parsed.NODE_ENV === 'production') {
    const hasCloudinary = Boolean(parsed.CLOUDINARY_CLOUD_NAME && parsed.CLOUDINARY_API_KEY && parsed.CLOUDINARY_API_SECRET);
    if (!hasCloudinary && parsed.STORAGE_DRIVER !== 'local') throw new Error('Configure Cloudinary or explicitly choose STORAGE_DRIVER=local');
  }
  return parsed;
}

export const config = parseConfig();
export type Config = typeof config;
