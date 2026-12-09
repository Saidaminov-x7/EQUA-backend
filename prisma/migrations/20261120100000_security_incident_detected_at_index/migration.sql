ALTER TYPE "SecurityIncidentCategory" ADD VALUE IF NOT EXISTS 'AUTHENTICATION_FAILURES';
ALTER TYPE "SecurityIncidentCategory" ADD VALUE IF NOT EXISTS 'RATE_LIMIT_TRIGGERS';

CREATE INDEX "SecurityIncident_detectedAt_idx" ON "SecurityIncident"("detectedAt");
