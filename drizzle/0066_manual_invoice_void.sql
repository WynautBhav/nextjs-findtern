-- Hand-written (owner rule, 1 Dec 2026): a hand-made invoice that is voided keeps its number and its row with status
-- 'void', but 0061's employer_payments_status_check did not list 'void', so the database refused the update (payroll
-- invoices could not be voided). Replace the check with the same list plus 'void'. NOT VALID first: new writes are checked,
-- old rows never fail the deploy. Also: a college's set-off invoice is a seat batch, and college_rollover_uses.order_id
-- (one credit use per order) pointed only at drive orders by foreign key, so a use could not name a seat batch: that key goes
-- (the id is now a drive order's or a seat batch's; the unique index still allows one use each). Idempotent. Rollback: rollback/0066_manual_invoice_void.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('public.employer_payments') IS NOT NULL THEN
    ALTER TABLE "employer_payments" DROP CONSTRAINT IF EXISTS "employer_payments_status_check";
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I IS NULL OR lower(%I) IN (%s)) NOT VALID', 'employer_payments', 'employer_payments_status_check', 'status', 'status', '''created'', ''pending'', ''paid'', ''failed'', ''cancelled'', ''expired'', ''refunded'', ''partially_refunded'', ''void''');
  END IF;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "employer_payments" VALIDATE CONSTRAINT "employer_payments_status_check";
EXCEPTION WHEN others THEN
  RAISE NOTICE 'employer_payments_status_check stays NOT VALID (new writes are still checked)';
END $$;
--> statement-breakpoint
ALTER TABLE "college_rollover_uses" DROP CONSTRAINT IF EXISTS "college_rollover_uses_order_id_fkey";
