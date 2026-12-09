import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';

export const DEFAULT_SECURITY_INCIDENT_RETENTION_DAYS = 90;
export const MIN_SECURITY_INCIDENT_RETENTION_DAYS = 30;
export const MAX_SECURITY_INCIDENT_RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

type RetentionOptions = {
  /** null explicitly selects the default; undefined reads the environment. */
  retentionDays?: string | null;
  now?: Date;
  logger?: Pick<FastifyBaseLogger, 'warn'>;
};

export type SecurityIncidentPurgeResult =
  | { status: 'PURGED'; retentionDays: number; cutoff: Date; historyDeleted: number; incidentsDeleted: number; auditLogsDeleted: number; notificationsDeleted: number }
  | { status: 'SKIPPED'; reason: 'INVALID_RETENTION_DAYS' }
  | { status: 'FAILED' };

function parseRetentionDays(value: string | null | undefined): number | null {
  if (value === undefined || value === null) return DEFAULT_SECURITY_INCIDENT_RETENTION_DAYS;
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) return null;
  const days = Number(normalized);
  if (!Number.isSafeInteger(days) || days < MIN_SECURITY_INCIDENT_RETENTION_DAYS || days > MAX_SECURITY_INCIDENT_RETENTION_DAYS) return null;
  return days;
}

export async function purgeSecurityIncidents(
  prisma: PrismaClient,
  options: RetentionOptions = {},
): Promise<SecurityIncidentPurgeResult> {
  const configuredValue = options.retentionDays === undefined
    ? process.env.SECURITY_INCIDENT_RETENTION_DAYS
    : options.retentionDays;
  const retentionDays = parseRetentionDays(configuredValue);
  if (retentionDays === null) {
    options.logger?.warn(
      { event: 'security_incident_retention_skipped', reason: 'INVALID_RETENTION_DAYS' },
      'Security incident retention purge skipped because configuration is invalid',
    );
    return { status: 'SKIPPED', reason: 'INVALID_RETENTION_DAYS' };
  }

  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  try {
    const deleted = await prisma.$transaction(async (tx) => {
      // The database trigger permits history deletes only within this transaction-local maintenance context.
      await tx.$executeRawUnsafe("SET LOCAL equa.security_incident_retention = 'on'");
      const history = await tx.securityIncidentStatusHistory.deleteMany({
        where: { incident: { is: { detectedAt: { lt: cutoff } } } },
      });
      const incidents = await tx.securityIncident.deleteMany({ where: { detectedAt: { lt: cutoff } } });
      const auditLogs = await tx.auditLog.deleteMany({
        where: {
          action: { in: ['SECURITY_INCIDENT', 'SECURITY_INCIDENT_STATUS_CHANGED'] },
          resource: { in: ['api_security', 'api_security_incident'] },
          timestamp: { lt: cutoff },
        },
      });
      const notifications = await tx.adminNotification.deleteMany({
        where: { type: 'SECURITY_INCIDENT', createdAt: { lt: cutoff } },
      });
      return {
        historyDeleted: history.count,
        incidentsDeleted: incidents.count,
        auditLogsDeleted: auditLogs.count,
        notificationsDeleted: notifications.count,
      };
    });
    return { status: 'PURGED', retentionDays, cutoff, ...deleted };
  } catch {
    options.logger?.warn(
      { event: 'security_incident_retention_failed' },
      'Security incident retention purge failed',
    );
    return { status: 'FAILED' };
  }
}
