ALTER TABLE "SiteSettings"
ADD COLUMN "announcementFontSize" INTEGER NOT NULL DEFAULT 14,
ADD COLUMN "announcementBold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "announcementItalic" BOOLEAN NOT NULL DEFAULT false;
