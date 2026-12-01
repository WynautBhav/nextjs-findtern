-- Rollback of drizzle/0062_guarantee_refund.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Drops the stored score-live date (only ever written by this release; the backfill can be redone from the interview dates).
SET LOCAL lock_timeout = '5s';
ALTER TABLE "intern_onboarding" DROP COLUMN IF EXISTS "ai_score_live_at";
DELETE FROM "_ft_migrations" WHERE "name" = '0062_guarantee_refund.sql';
