-- Rollback of drizzle/0064_college_rollover.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Run only when no 'rollover' wallet rows exist yet (they would lose their check). Drops the use ledger and the two checks.
SET LOCAL lock_timeout = '10s';
DROP TABLE IF EXISTS "college_rollover_uses";
ALTER TABLE "college_wallet_entries" DROP CONSTRAINT IF EXISTS "college_wallet_kind_check";
ALTER TABLE "college_wallet_entries" DROP CONSTRAINT IF EXISTS "college_wallet_rollover_negative";
DELETE FROM "_ft_migrations" WHERE "name" = '0064_college_rollover.sql';
