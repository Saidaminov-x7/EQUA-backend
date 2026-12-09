CREATE TYPE "SecurityIncidentCategory" AS ENUM ('AUTHORIZATION_DENIALS', 'UNKNOWN_ROUTE_SCAN', 'RESOURCE_ID_PROBE', 'PRIVATE_RESOURCE_ENUMERATION');
CREATE TYPE "SecurityIncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'RESOLVED', 'FALSE_POSITIVE');

CREATE TABLE "SecurityIncident" (
    "id" TEXT NOT NULL,
    "category" "SecurityIncidentCategory" NOT NULL,
    "status" "SecurityIncidentStatus" NOT NULL DEFAULT 'OPEN',
    "routeTemplate" TEXT,
    "threshold" INTEGER NOT NULL,
    "windowSeconds" INTEGER NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SecurityIncident_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityIncidentStatusHistory" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "fromStatus" "SecurityIncidentStatus",
    "toStatus" "SecurityIncidentStatus" NOT NULL,
    "actorId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityIncidentStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SecurityIncident_status_detectedAt_idx" ON "SecurityIncident"("status", "detectedAt");
CREATE INDEX "SecurityIncident_category_detectedAt_idx" ON "SecurityIncident"("category", "detectedAt");
CREATE UNIQUE INDEX "SecurityIncidentStatusHistory_incidentId_revision_key" ON "SecurityIncidentStatusHistory"("incidentId", "revision");
CREATE INDEX "SecurityIncidentStatusHistory_actorId_createdAt_idx" ON "SecurityIncidentStatusHistory"("actorId", "createdAt");

ALTER TABLE "SecurityIncidentStatusHistory" ADD CONSTRAINT "SecurityIncidentStatusHistory_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "SecurityIncident"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityIncidentStatusHistory" ADD CONSTRAINT "SecurityIncidentStatusHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_security_incident_history_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE'
       AND current_setting('lomfini.security_incident_retention', true) = 'on' THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Security incident status history is append-only';
END;
$$;

CREATE TRIGGER "SecurityIncidentStatusHistory_append_only"
BEFORE UPDATE OR DELETE ON "SecurityIncidentStatusHistory"
FOR EACH ROW EXECUTE FUNCTION prevent_security_incident_history_mutation();
