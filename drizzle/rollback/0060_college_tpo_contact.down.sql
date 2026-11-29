-- Rollback of drizzle/0060_college_tpo_contact.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Drops the TPO contact columns (only ever written by this release).
SET LOCAL lock_timeout = '5s';
ALTER TABLE "colleges" DROP COLUMN IF EXISTS "tpo_name";
ALTER TABLE "colleges" DROP COLUMN IF EXISTS "tpo_email";
ALTER TABLE "colleges" DROP COLUMN IF EXISTS "tpo_phone";
DELETE FROM "_ft_migrations" WHERE "name" = '0060_college_tpo_contact.sql';
