-- Rollback of drizzle/0068_employer_promo_product.sql. Never picked up by scripts/migrate.ts (subfolder).
SET LOCAL lock_timeout = '10s';
DROP INDEX IF EXISTS "promo_codes_code_ci_unique";
DROP TABLE IF EXISTS "promo_code_employers";
ALTER TABLE "promo_codes" DROP CONSTRAINT IF EXISTS "promo_codes_product_check";
ALTER TABLE "promo_codes" DROP COLUMN IF EXISTS "product";
DELETE FROM "_ft_migrations" WHERE "name" = '0068_employer_promo_product.sql';
