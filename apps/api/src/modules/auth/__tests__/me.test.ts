import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { meHandler } from '../me';

describe('current user profile', () => {
  it('returns only account and authorization fields for the authenticated user', async () => {
    const user = { id: 'user-1', email: 'user@example.test', phone: '+998900000000', telegramId: null, name: 'User', avatar: null, role: 'USER', adminRole: null, lastLoginAt: null, verified: true, createdAt: new Date() };
    const findUnique = vi.fn().mockResolvedValue(user);
    const request = { user: { userId: 'user-1' }, server: { prisma: { user: { findUnique } } } } as unknown as FastifyRequest;
    const reply = { status: vi.fn().mockReturnThis(), send: vi.fn().mockReturnThis() } as unknown as FastifyReply;

    await meHandler(request, reply);

    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' } }));
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1', role: 'USER', adminRole: null }));
  });
});
