UPDATE "CommerceProduct"
SET "legacyPublicId" = "publicId",
    "publicId" = gen_random_uuid()::text;
