import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { frontendTrafficModule } from './frontend-traffic';

const apps: ReturnType<typeof Fastify>[] = [];
const TOKEN = 'a'.repeat(64);

async function makeApp(token?: string) {
  const app = Fastify();
  apps.push(app);
  app.decorate('redis', { eval: vi.fn().mockResolvedValue(1) } as never);
  await app.register(frontendTrafficModule, { prefix: '/internal/security', token });
  await app.ready();
  return app;
}

afterEach(async () => Promise.all(apps.splice(0).map((app) => app.close())));

describe('internal frontend traffic telemetry', () => {
  it('rejects requests unless the server-to-server token matches', async () => {
    const app = await makeApp(TOKEN);
    const missing = await app.inject({ method: 'POST', url: '/internal/security/frontend-traffic', payload: { claim: 'GPT' } });
    const wrong = await app.inject({ method: 'POST', url: '/internal/security/frontend-traffic', headers: { 'x-equa-frontend-telemetry-token': 'wrong-token' }, payload: { claim: 'GPT' } });
    expect(missing.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
  });

  it('accepts only a fixed crawler claim and stores an aggregate without raw request data', async () => {
    const app = await makeApp(TOKEN);
    const response = await app.inject({
      method: 'POST', url: '/internal/security/frontend-traffic',
      headers: { 'x-equa-frontend-telemetry-token': TOKEN },
      payload: { claim: 'GPT', userAgent: 'GPTBot/1.0', path: '/private?token=secret' },
    });
    expect(response.statusCode).toBe(400);
    expect(app.redis.eval).not.toHaveBeenCalled();

    const accepted = await app.inject({
      method: 'POST', url: '/internal/security/frontend-traffic',
      headers: { 'x-equa-frontend-telemetry-token': TOKEN },
      payload: { claim: 'GPT' },
    });
    expect(accepted.statusCode).toBe(204);
    expect(app.redis.eval).toHaveBeenCalledWith(expect.any(String), 1, expect.stringMatching(/^equa:security:frontend-traffic:v1:\d{4}-\d{2}-\d{2}$/), 'GPT', '0', expect.any(String));
    expect(accepted.body).toBe('');
  });

  it('fails closed when no telemetry token is configured', async () => {
    const app = await makeApp();
    const response = await app.inject({ method: 'POST', url: '/internal/security/frontend-traffic', payload: { claim: 'GPT' } });
    expect(response.statusCode).toBe(404);
    expect(app.redis.eval).not.toHaveBeenCalled();
  });

  it('fails closed for a predictable token even when the configured length is long', async () => {
    const app = await makeApp('x'.repeat(64));
    const response = await app.inject({ method: 'POST', url: '/internal/security/frontend-traffic', headers: { 'x-equa-frontend-telemetry-token': 'x'.repeat(64) }, payload: { claim: 'GPT' } });
    expect(response.statusCode).toBe(404);
    expect(app.redis.eval).not.toHaveBeenCalled();
  });
});
