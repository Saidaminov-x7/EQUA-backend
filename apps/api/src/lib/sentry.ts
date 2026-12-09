import * as Sentry from '@sentry/node';
import type { Event } from '@sentry/node';

export function sanitizeSentryEvent<T extends Event>(event: T): T {
  const sanitized = { ...event };
  delete sanitized.user;
  delete sanitized.request;
  delete sanitized.extra;
  delete sanitized.breadcrumbs;
  if (sanitized.message) sanitized.message = 'Application error';
  if (sanitized.logentry) sanitized.logentry = { message: 'Application error' };
  if (sanitized.exception?.values) {
    sanitized.exception = {
      ...sanitized.exception,
      values: sanitized.exception.values.map((exception) => ({
        ...exception,
        value: exception.value ? '[redacted]' : exception.value,
      })),
    };
  }
  if (sanitized.contexts) {
    const contexts = { ...sanitized.contexts };
    delete contexts.user;
    sanitized.contexts = contexts;
  }
  return sanitized as T;
}

const dsn = process.env.SENTRY_DSN;
const environment = process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'unknown';
const release = process.env.SENTRY_RELEASE
  || process.env.RAILWAY_GIT_COMMIT_SHA
  || process.env.GIT_COMMIT_SHA;

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment,
  ...(release ? { release } : {}),
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
  },
  maxBreadcrumbs: 0,
  tracesSampleRate: environment === 'production' ? 0.1 : 1,
  beforeSend: sanitizeSentryEvent,
  beforeSendTransaction: sanitizeSentryEvent,
  initialScope: { tags: { service: 'equa-backend' } },
});
