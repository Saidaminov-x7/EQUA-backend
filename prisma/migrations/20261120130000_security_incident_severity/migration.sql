CREATE TYPE "SecurityIncidentSeverity" AS ENUM ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

ALTER TABLE "SecurityIncident"
ADD COLUMN "severity" "SecurityIncidentSeverity" NOT NULL DEFAULT 'MEDIUM';

UPDATE "SecurityIncident"
SET "severity" = CASE "category"
  WHEN 'UNKNOWN_ROUTE_SCAN' THEN 'LOW'::"SecurityIncidentSeverity"
  WHEN 'PRIVATE_RESOURCE_ENUMERATION' THEN 'HIGH'::"SecurityIncidentSeverity"
  ELSE 'MEDIUM'::"SecurityIncidentSeverity"
END;

CREATE INDEX "SecurityIncident_severity_detectedAt_idx"
ON "SecurityIncident"("severity", "detectedAt");
