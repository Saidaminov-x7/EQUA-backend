// apps/api/src/server.ts

import 'dotenv/config';
import './lib/sentry';
import * as Sentry from '@sentry/node';
import fastify from 'fastify';
import fastifyUnderPressure from '@fastify/under-pressure';
import { fastifyHelmet } from '@fastify/helmet';
import { fastifyCors } from '@fastify/cors';
import { createCorsOriginAllowlist, isCorsOriginAllowed } from './lib/cors-origins';
import { fastifyRateLimit } from '@fastify/rate-limit';
import fastifyCompress from '@fastify/compress';
import { fastifySwagger } from '@fastify/swagger';
import { fastifySwaggerUi } from '@fastify/swagger-ui';
import { fastifyJwt } from '@fastify/jwt';
import { fastifyCookie } from '@fastify/cookie';
import { fastifyStatic } from '@fastify/static';
import { fastifyMultipart } from '@fastify/multipart';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { ZodError } from 'zod';
import { createHash } from 'node:crypto';

import { mkdirSync } from 'fs';
import { config } from './config';
import { authModule } from './modules/auth';
import { mediaModule } from './modules/media';
import { adminModule } from './modules/admin';
import { adminDeviceSessionsModule } from './modules/admin/device-sessions';
import { staffModule } from './modules/admin/staff';
import { notificationsModule } from './modules/admin/notifications';
import { profileModule } from './modules/admin/profile';
import { themeModule } from './modules/admin/theme';
import { siteSettingsPublicModule } from './modules/site-settings';
import { errorReportsModule } from './modules/error-reports';
import { analyticsModule } from './modules/analytics';
import { capabilitiesModule } from './modules/features';
import { adminAiKnowledgeModule, publicAiKnowledgeModule } from './modules/ai-knowledge';
import { securityIncidentsAdminModule } from './modules/admin/security-incidents';
import { frontendTrafficModule } from './modules/internal/frontend-traffic';
import { securityPoliciesAdminModule } from './modules/admin/security-policies';
import { monitoringAdminModule } from './modules/admin/monitoring';
import { crawlerPolicyPublicModule } from './modules/crawler-policy-public';
import { createAdaptiveRateLimitCache } from './lib/adaptive-rate-limit-cache';
import { trustProxyOption } from './lib/trust-proxy';
import { registerNotFoundHandler } from './lib/notFoundHandler';
import { monitorAuthenticatedAuthorizationDenial } from './lib/security-denial-monitor';
import { monitorResourceNotFoundProbes, monitorUnmatchedRouteScan } from './lib/unmatched-route-monitor';
import { monitorSuccessfulResourceEnumeration } from './lib/successful-resource-enumeration-monitor';
import { monitorSecurityBurst } from './lib/security-burst-monitor';
import { createCrawlerTelemetryRecorder } from './lib/crawler-telemetry';
import { isCoreApiReady } from './lib/health-readiness';
import { getRuntimeCommitSha } from './lib/runtime-commit';
import { safeErrorLogFields } from './lib/safe-error-log';
import { safeHttpErrorMessage } from './lib/safe-error-response';
import { createIdleConnectionManager } from './lib/idle-connection-manager';
import { isSourceTemporarilyRestricted } from './lib/temporary-source-restriction';
import { goalsModule } from './modules/goals';
import { tasksModule } from './modules/tasks';
import { projectsModule } from './modules/projects';
import { habitsModule } from './modules/habits';
import { ideasModule } from './modules/ideas';
import { notesModule } from './modules/notes';
import { calendarModule } from './modules/calendar';
import { timeEntriesModule } from './modules/time-entries';
import { scheduleModule } from './modules/schedule';
import { syncEnvironmentSuperAdmins } from './lib/super-admins';
import { recordRequestMetric, startRequestMetric } from './lib/request-metrics';

const AUTHENTICATION_FAILURE_ROUTES = [
  '/auth/login',
  '/auth/login/phone/verify-code',
  '/auth/phone/verify-code',
] as const;

// ─── Инициализация клиентов ───────────────────────────────────────────────────

const prisma = new PrismaClient({
  log:
    config.NODE_ENV === 'development'
      ? [{ emit: 'event', level: 'query' }, { emit: 'stdout', level: 'error' }, { emit: 'stdout', level: 'warn' }]
      : [{ emit: 'event', level: 'query' }, { emit: 'stdout', level: 'error' }],
});

// C6: Предупреждение о медленных Prisma-запросах (> 500мс)
prisma.$on('query', (e) => {
  if (e.duration > 500) {
    server.log.warn({ durationMs: e.duration }, 'Slow Prisma query');
  }
});

const redis = new Redis(config.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  retryStrategy: (times) => Math.min(times * 50, 2000),
});

const connectionIdleMs = 30_000;
const prismaIdleManager = createIdleConnectionManager({
  idleMs: connectionIdleMs,
  connect: () => prisma.$connect(),
  disconnect: () => prisma.$disconnect(),
  onError: (error) => server.log.warn(safeErrorLogFields(error), '[Database] Idle disconnect failed'),
});
const redisIdleManager = createIdleConnectionManager({
  idleMs: connectionIdleMs,
  connect: async () => {
    if (redis.status !== 'ready' && redis.status !== 'connect' && redis.status !== 'connecting') {
      await redis.connect();
    }
  },
  disconnect: async () => {
    if (redis.status === 'ready' || redis.status === 'connect' || redis.status === 'connecting') {
      redis.disconnect();
    }
  },
  onError: (error) => server.log.warn(safeErrorLogFields(error), '[Redis] Idle disconnect failed'),
});

// Close idle connections so Railway Serverless can detect inactivity. Prisma
// middleware scopes database use to individual queries; Fastify hooks do the
// same for Redis, which the global rate limiter uses on every request.
prisma.$use(async (_params, next) => {
  await prismaIdleManager.acquire();
  try {
    return await next(_params);
  } finally {
    prismaIdleManager.release();
  }
});

// Убедимся, что директория для хранения файлов существует
mkdirSync(config.STORAGE_PATH, { recursive: true });

// ─── Создание сервера ─────────────────────────────────────────────────────────

const server = fastify({
  logger: {
    level: config.LOG_LEVEL,
    serializers: {
      req(request) {
        const fastifyRequest = request as typeof request & {
          id?: string;
          routeOptions?: { url?: string };
        };
        return {
          requestId: fastifyRequest.id,
          method: fastifyRequest.method,
          route: fastifyRequest.routeOptions?.url ?? 'unmatched',
        };
      },
    },
    ...(config.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
      : {}),
  },
  trustProxy: trustProxyOption(config.TRUST_PROXY_ADDRESSES),
  ajv: {
    customOptions: {
      strict: 'log',
      keywords: ['kind', 'modifier'],
    },
  },
});

if (config.NODE_ENV === 'production' && config.TRUST_PROXY_ADDRESSES.length === 0) {
  server.log.warn(
    'TRUST_PROXY_ADDRESSES is empty; forwarded client IP headers are ignored and rate limits use the direct peer address',
  );
}

const isAdaptiveRateLimitEnabled = createAdaptiveRateLimitCache(
  async () => {
    const settings = await prisma.siteSettings.findUnique({
      where: { id: 'singleton' },
      select: { adaptiveRateLimitEnabled: true },
    });
    return settings?.adaptiveRateLimitEnabled === true;
  },
  (error) => server.log.warn(safeErrorLogFields(error), '[Rate Limit] Failed to load adaptive settings; using the configured global limit'),
);

redis.on('error', (err) => {
  server.log.error(safeErrorLogFields(err), '[Redis] Connection error');
});

const recordApiTraffic = createCrawlerTelemetryRecorder(redis, () => {
  server.log.warn({ event: 'api_traffic_telemetry_unavailable' }, 'API traffic telemetry may be incomplete');
});

server.addHook('onRequest', async (request) => {
  startRequestMetric(request);
  await redisIdleManager.acquire();
});

// ─── Плагины безопасности ─────────────────────────────────────────────────────

// C4: Gzip/Brotli сжатие ответов (регистрировать до роутов)
server.register(fastifyCompress, { global: true, encodings: ['br', 'gzip', 'deflate'] });
server.register(fastifyUnderPressure, {
  maxEventLoopDelay: 1000,
  retryAfter: 5,
});

server.register(fastifyHelmet, {
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'res.cloudinary.com', 'data:'],
      connectSrc: ["'self'", ...config.CORS_ORIGINS],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
});

const allowedOrigins = createCorsOriginAllowlist(config.CORS_ORIGINS);

server.register(fastifyCors, {
  origin(origin, callback) {
    callback(null, isCorsOriginAllowed(origin, allowedOrigins));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
});

server.register(fastifyRateLimit, {
  redis,
  global: true,
  max: async (req) => {
    if (await isAdaptiveRateLimitEnabled()) {
      const routePath = req.url.split('?', 1)[0];
      const adaptiveLimitPaths: string[] = [
        '/api/v1/goals', '/api/v1/tasks', '/api/v1/projects',
        '/api/v1/habits', '/api/v1/ideas', '/api/v1/notes',
        '/api/v1/calendar', '/api/v1/time-entries', '/api/v1/schedule',
      ];
      if (adaptiveLimitPaths.some((route) =>
        routePath === route || routePath.startsWith(`${route}/`),
      )) {
        return 40;
      }
    }
    return config.RATE_LIMIT_MAX;
  },
  timeWindow: config.RATE_LIMIT_WINDOW,
  skipOnError: false,
  errorResponseBuilder: (_req, context) => ({
    statusCode: 429,
    error: 'Too Many Requests',
    message: `Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)}s`,
  }),
});

// Confirmed anonymous route scans receive a short Redis-backed restriction.
// Redis errors fail open, and the restriction never targets account IDs.
if (config.TRUST_PROXY_ADDRESSES.length > 0) {
  server.addHook('onRequest', async (request, reply) => {
    if (await isSourceTemporarilyRestricted(redis, request.ip, '/unmatched', server.log)) {
      return reply.status(429).send({ message: 'Too many requests. Try again later.' });
    }
  });
}

server.register(fastifyJwt, {
  secret: config.JWT_SECRET,
  cookie: {
    cookieName: 'accessToken',
    signed: false,
  },
  sign: {
    expiresIn: '60m',
  },
});

server.register(fastifyCookie);

server.register(fastifyMultipart, {
  limits: { fileSize: config.MAX_FILE_SIZE },
});

// ─── Статические файлы (загружаемые медиа) ───────────────────────────────────

server.register(fastifyStatic, {
  root: config.STORAGE_PATH,
  prefix: '/uploads/',
  decorateReply: false,
});

// ─── Swagger документация ─────────────────────────────────────────────────────

if (config.NODE_ENV !== 'production') {
  server.register(fastifySwagger, {
    openapi: {
      info: {
        title: 'EQUA API',
        description: 'Personal OS API',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
      security: [{ bearerAuth: [] }],
    },
  });
  server.register(fastifySwaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}

import { v2 as cloudinary } from 'cloudinary';

// ─── Декораторы DI ────────────────────────────────────────────────────────────

server.decorate('prisma', prisma);
server.decorate('redis', redis);

// ─── Маршруты модулей ─────────────────────────────────────────────────────────

server.register(authModule, { prefix: '/auth' });
server.register(mediaModule, { prefix: '/media' });

// ─── Административный модуль (требует роль ADMIN/AdminRole) ───────────────────
server.register(adminModule, { prefix: '/admin' });
server.register(adminDeviceSessionsModule, { prefix: '/admin' });
server.register(staffModule, { prefix: '/admin/staff' });
server.register(profileModule, { prefix: '/admin' });
server.register(themeModule, { prefix: '/admin' });
server.register(notificationsModule, { prefix: '/admin/notifications' });
server.register(securityIncidentsAdminModule, { prefix: '/admin/security/incidents', frontendTelemetryToken: config.EQUA_FRONTEND_TELEMETRY_TOKEN });
server.register(frontendTrafficModule, { prefix: '/internal/security', token: config.EQUA_FRONTEND_TELEMETRY_TOKEN });
server.register(securityPoliciesAdminModule, { prefix: '/admin/security/policies' });
server.register(monitoringAdminModule, { prefix: '/admin' });
server.register(capabilitiesModule, { prefix: '/api/v1' });
server.register(analyticsModule, { prefix: '/analytics' });
server.register(goalsModule, { prefix: '/api/v1/goals' });
server.register(tasksModule, { prefix: '/api/v1/tasks' });
server.register(projectsModule, { prefix: '/api/v1/projects' });
server.register(habitsModule, { prefix: '/api/v1/habits' });
server.register(ideasModule, { prefix: '/api/v1/ideas' });
server.register(notesModule, { prefix: '/api/v1/notes' });
server.register(calendarModule, { prefix: '/api/v1/calendar' });
server.register(timeEntriesModule, { prefix: '/api/v1/time-entries' });
server.register(scheduleModule, { prefix: '/api/v1/schedule' });

// ─── Публичные эндпоинты (без авторизации) ───────────────────────────────────
server.register(siteSettingsPublicModule, { prefix: '/site-settings' });
server.register(crawlerPolicyPublicModule, { prefix: '/public' });
server.register(publicAiKnowledgeModule, { prefix: '/ai-knowledge' });
server.register(adminAiKnowledgeModule, { prefix: '/admin/ai-knowledge' });
server.register(errorReportsModule, { prefix: '/error-reports' });

// ─── Health-check эндпоинты ───────────────────────────────────────────────────

server.get('/', async (_request, reply) => reply.send({
  name: 'EQUA API',
  status: 'ok',
  health: '/health',
  version: process.env.npm_package_version || '1.0.0',
}));

// B2: Health с реальной проверкой DB + Redis
server.get('/health', {
  schema: { tags: ['Health'] },
  config: { rateLimit: false },
}, async (_req, reply) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    await redis.ping();
    return reply.send({ status: 'ok', db: 'up', redis: 'up', timestamp: new Date().toISOString() });
  } catch (err) {
    server.log.error(safeErrorLogFields(err), 'Health check failed');
    return reply.status(503).send({ status: 'degraded', db: 'unknown', redis: 'unknown' });
  }
});

server.get('/health/live', {
  schema: { tags: ['Health'] },
}, async () => ({
  status: 'live',
  commit: getRuntimeCommitSha(process.env.RAILWAY_GIT_COMMIT_SHA),
  timestamp: new Date().toISOString(),
}));

server.get('/health/ai', {
  schema: { tags: ['Health'] },
}, async (request, reply) => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${config.OLLAMA_BASE_URL}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));

    if (res.ok) {
      await res.body?.cancel();
      return reply.send({
        status: 'up',
        service: 'ollama',
        timestamp: new Date().toISOString(),
      });
    }
    await res.body?.cancel();
    return reply.status(503).send({
      status: 'down',
      service: 'ollama',
      statusCode: res.status,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    request.log.warn({
      requestId: request.id,
      errorType: error instanceof Error ? error.name : 'unknown',
    }, 'AI health check failed');
    return reply.status(503).send({
      status: 'down',
      service: 'ollama',
      error: 'AI_SERVICE_UNAVAILABLE',
      timestamp: new Date().toISOString(),
    });
  }
});

server.get('/health/ready', {
  schema: { tags: ['Health'] },
}, async (_req, reply) => {
  const checks: Record<string, boolean> = {};

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = true;
  } catch {
    checks.database = false;
  }

  try {
    const pong = await redis.ping();
    checks.redis = pong === 'PONG';
  } catch {
    checks.redis = false;
  }

  if (config.CLOUDINARY_CLOUD_NAME && config.CLOUDINARY_API_KEY && config.CLOUDINARY_API_SECRET) {
    try {
      cloudinary.config({
        cloud_name: config.CLOUDINARY_CLOUD_NAME,
        api_key: config.CLOUDINARY_API_KEY,
        api_secret: config.CLOUDINARY_API_SECRET,
      });
      await cloudinary.api.ping();
      checks.cloudinary = true;
    } catch {
      checks.cloudinary = false;
    }
  }

  // AI Health Check
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const aiRes = await fetch(`${config.OLLAMA_BASE_URL}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeout));
    checks.aiService = aiRes.ok;
  } catch {
    checks.aiService = false;
  }

  // AI and Cloudinary are optional integrations: report their state, but only
  // database and Redis availability determine whether the core API is ready.
  const allHealthy = isCoreApiReady(checks.database, checks.redis);
  return reply.status(allHealthy ? 200 : 503).send({
    status: allHealthy ? 'ready' : 'degraded',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// B1: Запись в AuditLog при 401/403 (security events)
server.addHook('onResponse', async (request, reply) => {
  recordRequestMetric(request, reply.statusCode);
  recordApiTraffic(request.headers['user-agent'], reply.statusCode);
  const routeTemplate = request.routeOptions.url;
  const routineAuthProbe = routeTemplate === '/auth/refresh' || routeTemplate === '/auth/me' || routeTemplate?.startsWith('/admin/theme');
  const userId = request.user?.userId as string | undefined;
  const params = request.params && typeof request.params === 'object' ? request.params as Record<string, unknown> : {};
  const resourceId = [params.orderNumber, params.id].find((value): value is string => typeof value === 'string');

  if ((reply.statusCode === 401 || reply.statusCode === 403) && !routineAuthProbe) {
    await prisma.auditLog.create({
      data: {
        userId: userId ?? null,
        action: 'SECURITY_DENIED',
        resource: 'api_route',
        meta: {
          ...(routeTemplate ? { routeTemplate } : {}),
          method: request.method,
          statusCode: reply.statusCode,
        },
        timestamp: new Date(),
      },
    }).catch(() => server.log.warn({ event: 'security_audit_write_failed' }, 'Security audit write failed'));
  }

  if (reply.statusCode === 401 && routeTemplate && AUTHENTICATION_FAILURE_ROUTES.some((suffix) => routeTemplate === suffix || routeTemplate.endsWith(suffix))) {
    await monitorSecurityBurst({
      redis, prisma, logger: server.log,
      category: 'AUTHENTICATION_FAILURES',
      routeTemplate,
      sourceIp: request.ip,
      fingerprintSecret: config.JWT_SECRET,
    });
  }

  if (reply.statusCode === 429 && routeTemplate) {
    await monitorSecurityBurst({
      redis, prisma, logger: server.log,
      category: 'RATE_LIMIT_TRIGGERS',
      routeTemplate,
      sourceIp: request.ip,
      fingerprintSecret: config.JWT_SECRET,
    });
  }

  if (reply.statusCode === 403 && userId) {
    await monitorAuthenticatedAuthorizationDenial({ redis, prisma, logger: server.log, statusCode: reply.statusCode, userId, routeTemplate });
  }

  if (reply.statusCode === 404) {
    const routeMatched = Boolean(routeTemplate);
    await monitorUnmatchedRouteScan({
      redis,
      prisma,
      logger: server.log,
      method: request.method,
      statusCode: reply.statusCode,
      routeMatched,
      sourceIp: request.ip,
      requestPath: request.url.split('?', 1)[0],
    });
    await monitorResourceNotFoundProbes({
      redis,
      prisma,
      logger: server.log,
      method: request.method,
      statusCode: reply.statusCode,
      routeMatched,
      sourceIp: request.ip,
      routeTemplate,
      resourceId,
    });
  }

  if (reply.statusCode === 200 && request.method === 'GET') {
    await monitorSuccessfulResourceEnumeration({
      redis,
      prisma,
      logger: server.log,
      method: request.method,
      statusCode: reply.statusCode,
      userId,
      routeTemplate,
      resourceId,
    });
  }


});

server.addHook('onSend', async (_request, reply, payload) => {
  const traceId = Sentry.getActiveSpan()?.spanContext().traceId;
  if (traceId) reply.header('x-trace-id', traceId);
  return payload;
});

server.addHook('onResponse', async () => {
  redisIdleManager.release();
});

// ─── Глобальный обработчик ошибок ────────────────────────────────────────────

server.setErrorHandler((error, request, reply) => {
  const isProduction = config.NODE_ENV === 'production';
  const errorProperties: Record<string, unknown> = typeof error === 'object' && error !== null
    ? error as Record<string, unknown>
    : {};
  const errorType = error instanceof Error ? error.name : 'UnknownError';
  const errorCode = typeof errorProperties.code === 'string' ? errorProperties.code : undefined;
  const diagnosticStage = typeof errorProperties.diagnosticStage === 'string'
    ? errorProperties.diagnosticStage
    : 'request_handler';
  const statusCode = typeof errorProperties.statusCode === 'number' ? errorProperties.statusCode : 500;

  if (statusCode >= 500) {
    Sentry.withScope((scope) => {
      scope.setTag('service', 'backend');
      scope.setTag('route', request.routeOptions.url ?? 'unmatched');
      scope.setContext('request', {
        requestId: request.id,
        method: request.method,
        statusCode,
      });
      Sentry.captureException(error);
    });
  }

  // Keep request diagnostics useful without recording query strings or error payloads.
  request.log.error({
    requestId: request.id,
    diagnosticStage,
    ...safeErrorLogFields(error),
    method: request.method,
    route: request.routeOptions.url,
  }, 'Request error');

  if (error instanceof ZodError) {
    return reply.status(400).send({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed',
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  // Fastify validation errors (400)
  if (Array.isArray(errorProperties.validation)) {
    return reply.status(400).send({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed',
      details: isProduction ? undefined : errorProperties.validation,
    });
  }

  // Rate limit (429)
  if (statusCode === 429) {
    return reply.status(429).send({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many requests. Try again later.',
    });
  }

  // Известные ошибки приложения
  return reply.status(statusCode).send({
    statusCode,
    error: statusCode === 500 ? 'Internal Server Error' : errorType,
    message: safeHttpErrorMessage(statusCode),
  });
});

// ─── Not Found handler ────────────────────────────────────────────────────────

registerNotFoundHandler(server, (request) => isSourceTemporarilyRestricted(redis, request.ip, '/unmatched', server.log));


// ─── Запуск и Graceful Shutdown ───────────────────────────────────────────────

const start = async () => {
  try {
    const configuredSuperAdmins = await syncEnvironmentSuperAdmins(prisma);
    if (configuredSuperAdmins > 0) {
      server.log.info('Environment-managed super admin accounts synchronized');
    } else {
      server.log.warn('ADMIN_EMAIL and ADMIN_PASSWORD are not set; admin bootstrap skipped');
    }

    await server.listen({ port: config.PORT, host: '0.0.0.0' });
    server.log.info(`✅ Server listening on port ${config.PORT} (${config.NODE_ENV})`);
    // The startup admin sync may have opened Prisma; let both clients close
    // after the same quiet grace period used for request activity.
    prismaIdleManager.scheduleClose();
    redisIdleManager.scheduleClose();

    // Предупреждение о включённых флагах Категории 2 (без полной бэкенд-интеграции)
    try {
      const siteSettings = await prisma.siteSettings.findUnique({ where: { id: 'singleton' } });
      const unimplementedFlags = [
        'paymeClickEnabled',
        'autoFiscalizationEnabled',
        'smsGatewayEnabled',
        'oneIdAuthEnabled',
        'geoIpValidationEnabled',
        'fieldEncryptionEnabled',
        'sessionQuarantineEnabled',
        'deviceIpBanEnabled',
        'tokenRotationEnabled',
        'thunderingHerdEnabled',
        'watermarkDetectorEnabled',
        'openTelemetryEnabled',
      ];
      const settingsFlags = siteSettings as unknown as Record<string, unknown> | null;
      const enabledUnimplemented = unimplementedFlags.filter(
        (flag) => settingsFlags?.[flag] === true,
      );
      if (enabledUnimplemented.length > 0) {
        server.log.warn(
          { flags: enabledUnimplemented },
          '[Config] Включены флаги без реальной backend-логики — они помечены как «В разработке» и не влияют на поведение системы',
        );
      }
    } catch {}
  } catch (err) {
    server.log.error(err, 'Failed to start server');
    process.exit(1);
  }
};

const shutdown = async (signal: string) => {
  server.log.info(`Received ${signal}, graceful shutdown...`);
  try {
    await server.close();
    await Promise.all([prismaIdleManager.close(), redisIdleManager.close()]);
    await prisma.$disconnect();
    redis.disconnect();
    server.log.info('Server closed gracefully');
    process.exit(0);
  } catch (err) {
    server.log.error(err, 'Error during shutdown');
    process.exit(1);
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
