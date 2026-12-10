// apps/api/src/modules/auth/schemas.ts

import { z } from 'zod';
import { Role } from '@prisma/client';
import { uzbekPhoneSchema } from './phone';

export const passwordValidation = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(256, 'Password must not exceed 256 characters')
  .regex(/[a-z]/, 'Password must include a lowercase letter')
  .regex(/[A-Z]/, 'Password must include an uppercase letter')
  .regex(/\d/, 'Password must include a digit');

export const registerSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  phone: uzbekPhoneSchema,
  password: passwordValidation,
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  // Запрещаем прямую регистрацию с ролью ADMIN через публичный эндпоинт
  role: z.literal(Role.USER).default(Role.USER),
});

export type RegisterDto = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  password: z.string().min(1, 'Password is required').max(256),
});

export type LoginDto = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

export type RefreshDto = z.infer<typeof refreshSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email('Invalid email address').max(255),
  locale: z.enum(['ru', 'uz', 'en']).optional().default('ru'),
});

export type ForgotPasswordDto = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(10, 'Invalid or expired token'),
  password: passwordValidation,
});

export type ResetPasswordDto = z.infer<typeof resetPasswordSchema>;
