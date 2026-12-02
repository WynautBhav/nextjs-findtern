-- Rollback of drizzle/0067_payout_kind_payroll.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Run only when no intern_payouts row has kind 'payroll' (it would fail the old check): delete or re-kind those first.
SET LOCAL lock_timeout = '10s';
ALTER TABLE "intern_payouts" DROP CONSTRAINT IF EXISTS "intern_payouts_kind_check";
ALTER TABLE "intern_payouts" ADD CONSTRAINT "intern_payouts_kind_check" CHECK ("kind" IS NULL OR lower("kind") IN ('stipend', 'completion_bonus')) NOT VALID;
DELETE FROM "_ft_migrations" WHERE "name" = '0067_payout_kind_payroll.sql';
