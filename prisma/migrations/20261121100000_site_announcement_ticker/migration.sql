ALTER TABLE "SiteSettings"
ADD COLUMN "announcementMessages" JSONB,
ADD COLUMN "announcementIntervalSeconds" INTEGER NOT NULL DEFAULT 5;
