-- Rollback of drizzle/0059_withdraw_reason_and_call_dates.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Drops the withdrawal reasons and the edited call dates (both only ever written by this release).
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS "proposal_withdrawals";
ALTER TABLE "admin_follow_ups" DROP COLUMN IF EXISTS "called_at";
DELETE FROM "_ft_migrations" WHERE "name" = '0059_withdraw_reason_and_call_dates.sql';
