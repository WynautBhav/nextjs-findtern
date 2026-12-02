-- Hand-written (owner rule, 2 Dec 2026): admin records a payroll salary payment to a candidate on a USD full-time offer (Findtern runs the
-- payroll) as an intern_payouts row of kind 'payroll', entered already paid. 0061's intern_payouts_kind_check listed only 'stipend' and
-- 'completion_bonus', so the database refused it. Replace the check with the same list plus 'payroll'. NOT VALID first: new writes are
-- checked, old rows never fail the deploy. Idempotent. Rollback: rollback/0067_payout_kind_payroll.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.intern_payouts') IS NOT NULL THEN
    ALTER TABLE "intern_payouts" DROP CONSTRAINT IF EXISTS "intern_payouts_kind_check";
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I IS NULL OR lower(%I) IN (%s)) NOT VALID', 'intern_payouts', 'intern_payouts_kind_check', 'kind', 'kind', '''stipend'', ''completion_bonus'', ''payroll''');
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "intern_payouts" VALIDATE CONSTRAINT "intern_payouts_kind_check";
EXCEPTION WHEN others THEN
  RAISE NOTICE 'intern_payouts_kind_check stays NOT VALID (new writes are still checked)';
END $$;
