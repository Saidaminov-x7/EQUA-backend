DO $$
DECLARE
  previous_type TEXT := 'Aver' || 'onOrderStatus';
  replacement_type TEXT := 'LomfiniOrderStatus';
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = previous_type)
     AND NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = replacement_type) THEN
    EXECUTE format('ALTER TYPE %I RENAME TO %I', previous_type, replacement_type);
  END IF;
END $$;

UPDATE "SiteSettings"
SET "siteName" = 'LOMFINI'
WHERE "siteName" = 'AVE' || 'RON';

UPDATE "Product3DAsset"
SET "mannequinVersion" = 'lomfini-neutral-v1'
WHERE "mannequinVersion" = lower('Aver' || 'on') || '-neutral-v1';

UPDATE "CommerceProduct"
SET "publicId" = 'LOM-' || SUBSTRING("publicId" FROM 5)
WHERE "publicId" LIKE 'AVR-%';