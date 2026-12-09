import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type { ZodType } from 'zod';
import { authMiddleware } from '../lib/authMiddleware';

export interface PrivateCrudOperations<T, Create, Update> {
  list(server: FastifyInstance, userId: string): Promise<T[]>;
  get(server: FastifyInstance, userId: string, id: string): Promise<T | null>;
  create(server: FastifyInstance, userId: string, data: Create): Promise<T>;
  update(server: FastifyInstance, userId: string, id: string, data: Update): Promise<T | null>;
  delete(server: FastifyInstance, userId: string, id: string): Promise<boolean>;
}

export function privateCrudModule<T, Create, Update>(
  createSchema: ZodType<Create>,
  updateSchema: ZodType<Update>,
  operations: PrivateCrudOperations<T, Create, Update>,
): FastifyPluginAsync {
  return async (server) => {
    const authenticated = { preHandler: [authMiddleware] };

    server.get('/', authenticated, (request) => operations.list(server, request.user.userId));

    server.post('/', authenticated, async (request, reply) => {
      const parsed = createSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ message: 'Invalid request body', issues: parsed.error.issues });
      return reply.status(201).send(await operations.create(server, request.user.userId, parsed.data));
    });

    server.get<{ Params: { id: string } }>('/:id', authenticated, async (request, reply) => {
      const item = await operations.get(server, request.user.userId, request.params.id);
      return item ? reply.send(item) : reply.status(404).send({ message: 'Not found' });
    });

    server.patch<{ Params: { id: string } }>('/:id', authenticated, async (request, reply) => {
      const parsed = updateSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ message: 'Invalid request body', issues: parsed.error.issues });
      const item = await operations.update(server, request.user.userId, request.params.id, parsed.data);
      return item ? reply.send(item) : reply.status(404).send({ message: 'Not found' });
    });

    server.delete<{ Params: { id: string } }>('/:id', authenticated, async (request, reply) => {
      const deleted = await operations.delete(server, request.user.userId, request.params.id);
      return deleted ? reply.status(204).send() : reply.status(404).send({ message: 'Not found' });
    });
  };
}
