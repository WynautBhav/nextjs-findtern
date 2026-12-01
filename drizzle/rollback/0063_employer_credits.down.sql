-- Rollback of drizzle/0063_employer_credits.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Drops the timesheet surplus table (only ever written by this release). Refunds recorded from it stay on the orders.
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS "employer_credits";
DELETE FROM "_ft_migrations" WHERE "name" = '0063_employer_credits.sql';
