CREATE TYPE "KnowledgeStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "KnowledgeCategory" AS ENUM ('ABOUT', 'HOW_IT_WORKS', 'ORDERS', 'PAYMENT', 'DELIVERY', 'RETURNS', 'ACCOUNTS', 'CUSTOMER_SECURITY', 'CATALOG', 'FAQ', 'CONTACTS');

CREATE TABLE "KnowledgeEntry" (
    "id" TEXT NOT NULL,
    "category" "KnowledgeCategory" NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "publishedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "publishedAt" TIMESTAMP(3),
    CONSTRAINT "KnowledgeEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "KnowledgeEntryVersion" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "category" "KnowledgeCategory" NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "status" "KnowledgeStatus" NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeEntryVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KnowledgeEntry_locale_slug_key" ON "KnowledgeEntry"("locale", "slug");
CREATE INDEX "KnowledgeEntry_status_locale_category_idx" ON "KnowledgeEntry"("status", "locale", "category");
CREATE INDEX "KnowledgeEntry_updatedAt_idx" ON "KnowledgeEntry"("updatedAt");
CREATE UNIQUE INDEX "KnowledgeEntryVersion_entryId_revision_key" ON "KnowledgeEntryVersion"("entryId", "revision");
CREATE INDEX "KnowledgeEntryVersion_createdById_createdAt_idx" ON "KnowledgeEntryVersion"("createdById", "createdAt");

ALTER TABLE "KnowledgeEntry" ADD CONSTRAINT "KnowledgeEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "KnowledgeEntry" ADD CONSTRAINT "KnowledgeEntry_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "KnowledgeEntry" ADD CONSTRAINT "KnowledgeEntry_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "KnowledgeEntryVersion" ADD CONSTRAINT "KnowledgeEntryVersion_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "KnowledgeEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "KnowledgeEntryVersion" ADD CONSTRAINT "KnowledgeEntryVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION prevent_knowledge_entry_version_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Knowledge entry versions are immutable';
END;
$$;

CREATE TRIGGER "KnowledgeEntryVersion_immutable"
BEFORE UPDATE OR DELETE ON "KnowledgeEntryVersion"
FOR EACH ROW EXECUTE FUNCTION prevent_knowledge_entry_version_mutation();
