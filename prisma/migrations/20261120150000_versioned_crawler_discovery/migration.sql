ALTER TABLE "SecurityPolicyState"
ADD COLUMN "publicCrawlerDiscoveryEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "SecurityPolicyVersion"
ADD COLUMN "publicCrawlerDiscoveryEnabled" BOOLEAN NOT NULL DEFAULT true;
