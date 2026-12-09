CREATE TABLE "SecurityPolicyState" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "adaptiveRateLimitEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityPolicyState_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SecurityPolicyVersion" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL DEFAULT 'singleton',
    "revision" INTEGER NOT NULL,
    "adaptiveRateLimitEnabled" BOOLEAN NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceRevision" INTEGER,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityPolicyVersion_pkey" PRIMARY KEY ("id")
);

INSERT INTO "SecurityPolicyState" ("id", "revision", "adaptiveRateLimitEnabled", "updatedAt")
SELECT 'singleton', 1, COALESCE((SELECT "adaptiveRateLimitEnabled" FROM "SiteSettings" WHERE "id" = 'singleton'), true), CURRENT_TIMESTAMP;

INSERT INTO "SecurityPolicyVersion" ("id", "policyId", "revision", "adaptiveRateLimitEnabled", "action", "reason", "actorId", "createdAt")
SELECT 'security-policy-initial-version', 'singleton', 1, "adaptiveRateLimitEnabled", 'INITIAL', 'Initial snapshot captured by migration', NULL, CURRENT_TIMESTAMP
FROM "SecurityPolicyState" WHERE "id" = 'singleton';

CREATE UNIQUE INDEX "SecurityPolicyVersion_policyId_revision_key" ON "SecurityPolicyVersion"("policyId", "revision");
CREATE INDEX "SecurityPolicyVersion_actorId_createdAt_idx" ON "SecurityPolicyVersion"("actorId", "createdAt");
CREATE INDEX "SecurityPolicyVersion_createdAt_idx" ON "SecurityPolicyVersion"("createdAt");

ALTER TABLE "SecurityPolicyState" ADD CONSTRAINT "SecurityPolicyState_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SecurityPolicyVersion" ADD CONSTRAINT "SecurityPolicyVersion_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "SecurityPolicyState"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SecurityPolicyVersion" ADD CONSTRAINT "SecurityPolicyVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_security_policy_version_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Security policy versions are append-only';
END;
$$;

CREATE TRIGGER "SecurityPolicyVersion_append_only"
BEFORE UPDATE OR DELETE ON "SecurityPolicyVersion"
FOR EACH ROW EXECUTE FUNCTION prevent_security_policy_version_mutation();
