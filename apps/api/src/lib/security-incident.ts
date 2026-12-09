import { createHash } from 'node:crypto';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';

type SecurityPrisma = FastifyInstance['prisma'];

export interface SecurityIncident {
  category: 'AUTHENTICATION_FAILURES' | 'AUTHORIZATION_DENIALS' | 'RATE_LIMIT_TRIGGERS' | 'UNKNOWN_ROUTE_SCAN' | 'RESOURCE_ID_PROBE' | 'PRIVATE_RESOURCE_ENUMERATION';
  routeTemplate?: string;
  threshold: number;
  windowSeconds: number;
  /** Opaque alert-key trigger, hashed before it is used as the persisted incident ID. */
  triggerKey: string;
}

export function severityForSecurityIncident(category: SecurityIncident['category']) {
  switch (category) {
    case 'UNKNOWN_ROUTE_SCAN': return 'LOW' as const;
    case 'AUTHENTICATION_FAILURES':
    case 'AUTHORIZATION_DENIALS':
    case 'RATE_LIMIT_TRIGGERS':
    case 'RESOURCE_ID_PROBE': return 'MEDIUM' as const;
    case 'PRIVATE_RESOURCE_ENUMERATION': return 'HIGH' as const;
  }
}

export function sourceTypeForSecurityIncident(category: SecurityIncident['category']) {
  switch (category) {
    case 'AUTHORIZATION_DENIALS':
    case 'PRIVATE_RESOURCE_ENUMERATION': return 'ACCOUNT' as const;
    case 'AUTHENTICATION_FAILURES':
    case 'RATE_LIMIT_TRIGGERS':
    case 'UNKNOWN_ROUTE_SCAN':
    case 'RESOURCE_ID_PROBE': return 'NETWORK' as const;
  }
}

function incidentIdFromTrigger(triggerKey: string): string {
  const bytes = createHash('sha256').update(triggerKey).digest().subarray(0, 16);
  // Mark the deterministic value as a version-5 UUID with the RFC variant bits.
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function writeSecurityIncident(
  prisma: SecurityPrisma,
  logger: FastifyBaseLogger,
  incident: SecurityIncident,
): Promise<void> {
  const safeRoute = incident.routeTemplate && /^\/[A-Za-z0-9_:/-]{1,180}$/.test(incident.routeTemplate)
    ? incident.routeTemplate
    : undefined;
  const detectedAt = new Date();
  const id = incidentIdFromTrigger(incident.triggerKey);
  try {
    const inserted = await prisma.securityIncident.createMany({
      data: [{
        id,
        category: incident.category,
        severity: severityForSecurityIncident(incident.category),
        sourceType: sourceTypeForSecurityIncident(incident.category),
        routeTemplate: safeRoute,
        threshold: incident.threshold,
        windowSeconds: incident.windowSeconds,
        detectedAt,
      }],
      skipDuplicates: true,
    });
    // Only the request that atomically inserts this alert trigger emits side effects.
    if (inserted.count === 0) return;
  } catch {
    logger.warn({ event: 'security_incident_registry_write_failed', category: incident.category }, 'Security incident registry write failed');
    return;
  }
  try {
    await prisma.auditLog.create({
      data: {
        action: 'SECURITY_INCIDENT',
        resource: 'api_security',
        meta: {
          category: incident.category,
          ...(safeRoute ? { routeTemplate: safeRoute } : {}),
          threshold: incident.threshold,
          windowSeconds: incident.windowSeconds,
        },
      },
    });
    await prisma.adminNotification.create({
      data: {
        type: 'SECURITY_INCIDENT',
        title: 'Обнаружена подозрительная активность API',
        message: `Сработало правило безопасности ${incident.category}. Подробности без персональных данных записаны в журнал аудита.`,
        link: '/activity',
      },
    });
  } catch {
    logger.warn({ event: 'security_incident_notification_failed', category: incident.category }, 'Security incident could not be recorded');
  }
}
