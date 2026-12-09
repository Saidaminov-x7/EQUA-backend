-- Replace the legacy marketplace and commerce domain with EQUA Personal OS.
-- Historical migrations remain unchanged and this migration only runs after them.

DROP TABLE IF EXISTS
  "CommerceCheckoutIdempotency", "CommerceCartItem", "CommerceCart",
  "CommerceDeliveryStatusHistory", "CommerceDelivery", "CommerceOrderStatusHistory",
  "CommerceOrderItem", "CommercePayment", "CommerceOrder", "CommerceExpense",
  "CommerceTelegramPublication", "CommerceRecentlyViewedProduct", "CommerceProductReviewMedia",
  "CommerceProductReview", "CommerceProductVariant", "CommerceProductImage", "CommerceProduct",
  "CommerceCategory", "CommercePromoCodeUsage", "CommercePromoCode", "CommerceAnalyticsEvent",
  "SupplierPurchase", "CargoShipmentItem", "CargoShipment", "OutfitItem", "Outfit",
  "ProductFavorite", "ProductPriceAlert", "ProductImageEmbedding", "Product3DGenerationJob",
  "Product3DAsset", "ImportedProduct", "CustomOrderRequest", "CommerceExpense",
  "PromotionPurchase", "PromoCodeUsage", "PromoCode", "SearchQueryLog",
  "ViewingRequest", "ListingReport", "PriceHistory", "SavedSearch", "Favorite",
  "Review", "ChatMessage", "AIChatMessage", "AISession", "VisitLog", "PageSection", "Page",
  "Listing"
CASCADE;

-- Keep User and Media, but remove attributes that existed only for old domains.
ALTER TABLE "User"
  DROP COLUMN IF EXISTS "heightCm",
  DROP COLUMN IF EXISTS "weightKg",
  DROP COLUMN IF EXISTS "catalogCountry";
ALTER TABLE "Media" DROP COLUMN IF EXISTS "listingId";

-- Remove CMS, listing, product and storefront settings while retaining account/security settings.
ALTER TABLE "SiteSettings"
  DROP COLUMN IF EXISTS "autoModerationEnabled",
  DROP COLUMN IF EXISTS "maxImagesPerListing",
  DROP COLUMN IF EXISTS "listingsPerPage",
  DROP COLUMN IF EXISTS "navLinks",
  DROP COLUMN IF EXISTS "maxProductPhotos",
  DROP COLUMN IF EXISTS "maxProductPhotoSizeMb",
  DROP COLUMN IF EXISTS "yandexMetrikaEnabled",
  DROP COLUMN IF EXISTS "announcementMessages",
  DROP COLUMN IF EXISTS "announcementIntervalSeconds",
  DROP COLUMN IF EXISTS "announcementFontSize",
  DROP COLUMN IF EXISTS "announcementBold",
  DROP COLUMN IF EXISTS "announcementItalic",
  DROP COLUMN IF EXISTS "mobilePinchZoomEnabled",
  DROP COLUMN IF EXISTS "deviceIpBanEnabled";
ALTER TABLE "SiteSettings" ALTER COLUMN "siteName" SET DEFAULT 'EQUA';
ALTER TABLE "SiteSettings" ALTER COLUMN "googleAuthEnabled" SET DEFAULT true;
UPDATE "SiteSettings" SET "siteName" = 'EQUA' WHERE "siteName" IN ('LOMFINI', 'AVERON', 'Ijarauz');
ALTER TABLE "AdminThemeSettings"
  ALTER COLUMN "primaryColor" SET DEFAULT '#8065f2',
  ALTER COLUMN "secondaryColor" SET DEFAULT '#f47718',
  ALTER COLUMN "borderRadius" SET DEFAULT '1.0625rem';
ALTER TABLE "ThemeSettings"
  ALTER COLUMN "primaryColor" SET DEFAULT '#8065f2',
  ALTER COLUMN "secondaryColor" SET DEFAULT '#f47718',
  ALTER COLUMN "backgroundColor" SET DEFAULT '#1c1c1c',
  ALTER COLUMN "textColor" SET DEFAULT '#f4f4f5',
  ALTER COLUMN "borderRadius" SET DEFAULT '1.0625rem';

-- Convert legacy role/category enum values without losing account or knowledge rows.
ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User" ALTER COLUMN "role" TYPE TEXT USING (CASE WHEN "role"::text = 'LANDLORD' THEN 'USER' ELSE "role"::text END);
DROP TYPE IF EXISTS "Role" CASCADE;
CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN');
ALTER TABLE "User" ALTER COLUMN "role" TYPE "Role" USING "role"::"Role";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'USER';

ALTER TABLE "KnowledgeEntry" ALTER COLUMN "category" TYPE TEXT USING 'GENERAL';
ALTER TABLE "KnowledgeEntryVersion" ALTER COLUMN "category" TYPE TEXT USING 'GENERAL';
DROP TYPE IF EXISTS "KnowledgeCategory" CASCADE;
CREATE TYPE "KnowledgeCategory" AS ENUM ('GENERAL');
ALTER TABLE "KnowledgeEntry" ALTER COLUMN "category" TYPE "KnowledgeCategory" USING 'GENERAL'::"KnowledgeCategory";
ALTER TABLE "KnowledgeEntryVersion" ALTER COLUMN "category" TYPE "KnowledgeCategory" USING 'GENERAL'::"KnowledgeCategory";

DROP TYPE IF EXISTS
  "ListingType", "ListingStatus", "Amenity", "MessageReadStatus", "ModerationStatus",
  "PromotionTier", "ReportReason", "ReportStatus", "ViewingStatus", "ProductImageEmbeddingStatus",
  "ProductSource", "ImportStatus", "ProductPublicationStatus", "AveronOrderStatus", "LomfiniOrderStatus", "PaymentState",
  "SupplierPurchaseStatus", "ShipmentState", "ExpenseType", "ProductCountry",
  "CommerceProductReviewStatus", "CommerceProductReviewFit", "TelegramPublicationStatus",
  "PurchaseStatus", "CommerceDeliveryMethod", "CommerceDeliveryStatus", "FittingGarmentLayer",
  "Product3DAssetStatus", "Product3DAssetSource", "Product3DGenerationStatus"
CASCADE;

CREATE TYPE "GoalStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'PAUSED');
CREATE TYPE "TaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'DONE');
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNING', 'ACTIVE', 'COMPLETED', 'ON_HOLD');
CREATE TYPE "HabitCadence" AS ENUM ('DAILY', 'WEEKLY', 'CUSTOM');
CREATE TYPE "HabitStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

CREATE TABLE "Goal" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" "GoalStatus" NOT NULL DEFAULT 'ACTIVE',
  "targetDate" TIMESTAMP(3),
  "progress" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Goal_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Project" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Task" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
  "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
  "dueDate" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "goalId" TEXT,
  "projectId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Habit" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "cadence" "HabitCadence" NOT NULL DEFAULT 'DAILY',
  "status" "HabitStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Habit_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "HabitCheckIn" (
  "id" TEXT NOT NULL,
  "habitId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HabitCheckIn_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Idea" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Idea_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Note" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CalendarEvent" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CalendarEvent_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "TimeEntry" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "endedAt" TIMESTAMP(3),
  "durationSec" INTEGER NOT NULL DEFAULT 0,
  "category" TEXT NOT NULL DEFAULT 'WORK',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TimeEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HabitCheckIn_habitId_date_key" ON "HabitCheckIn"("habitId", "date");
CREATE INDEX "Goal_userId_status_idx" ON "Goal"("userId", "status");
CREATE INDEX "Goal_userId_targetDate_idx" ON "Goal"("userId", "targetDate");
CREATE INDEX "Project_userId_status_idx" ON "Project"("userId", "status");
CREATE INDEX "Task_userId_status_idx" ON "Task"("userId", "status");
CREATE INDEX "Task_userId_dueDate_idx" ON "Task"("userId", "dueDate");
CREATE INDEX "Task_goalId_idx" ON "Task"("goalId");
CREATE INDEX "Task_projectId_idx" ON "Task"("projectId");
CREATE INDEX "Habit_userId_status_idx" ON "Habit"("userId", "status");
CREATE INDEX "HabitCheckIn_habitId_date_idx" ON "HabitCheckIn"("habitId", "date");
CREATE INDEX "Idea_userId_updatedAt_idx" ON "Idea"("userId", "updatedAt");
CREATE INDEX "Note_userId_updatedAt_idx" ON "Note"("userId", "updatedAt");
CREATE INDEX "CalendarEvent_userId_startsAt_idx" ON "CalendarEvent"("userId", "startsAt");
CREATE INDEX "TimeEntry_userId_startedAt_idx" ON "TimeEntry"("userId", "startedAt");
CREATE INDEX "TimeEntry_userId_endedAt_idx" ON "TimeEntry"("userId", "endedAt");

ALTER TABLE "Goal" ADD CONSTRAINT "Goal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Habit" ADD CONSTRAINT "Habit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HabitCheckIn" ADD CONSTRAINT "HabitCheckIn_habitId_fkey" FOREIGN KEY ("habitId") REFERENCES "Habit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Idea" ADD CONSTRAINT "Idea_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Note" ADD CONSTRAINT "Note_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TimeEntry" ADD CONSTRAINT "TimeEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
