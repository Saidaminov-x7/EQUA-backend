CREATE TYPE "SecurityIncidentSourceType" AS ENUM ('NETWORK', 'ACCOUNT', 'UNKNOWN');

ALTER TABLE "SecurityIncident"
ADD COLUMN "sourceType" "SecurityIncidentSourceType" NOT NULL DEFAULT 'UNKNOWN';

UPDATE "SecurityIncident"
SET "sourceType" = CASE "category"
  WHEN 'AUTHORIZATION_DENIALS' THEN 'ACCOUNT'::"SecurityIncidentSourceType"
  WHEN 'PRIVATE_RESOURCE_ENUMERATION' THEN 'ACCOUNT'::"SecurityIncidentSourceType"
  WHEN 'AUTHENTICATION_FAILURES' THEN 'NETWORK'::"SecurityIncidentSourceType"
  WHEN 'RATE_LIMIT_TRIGGERS' THEN 'NETWORK'::"SecurityIncidentSourceType"
  WHEN 'UNKNOWN_ROUTE_SCAN' THEN 'NETWORK'::"SecurityIncidentSourceType"
  WHEN 'RESOURCE_ID_PROBE' THEN 'NETWORK'::"SecurityIncidentSourceType"
  ELSE 'UNKNOWN'::"SecurityIncidentSourceType"
END;

CREATE INDEX "SecurityIncident_sourceType_detectedAt_idx"
ON "SecurityIncident"("sourceType", "detectedAt");
