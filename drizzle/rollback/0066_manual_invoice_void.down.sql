-- Rollback of drizzle/0066_manual_invoice_void.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Run only when no employer_payments row has status 'void' (it would fail the old check); void those first with a different status.
SET LOCAL lock_timeout = '10s';
ALTER TABLE "employer_payments" DROP CONSTRAINT IF EXISTS "employer_payments_status_check";
ALTER TABLE "employer_payments" ADD CONSTRAINT "employer_payments_status_check" CHECK ("status" IS NULL OR lower("status") IN ('created', 'pending', 'paid', 'failed', 'cancelled', 'expired', 'refunded', 'partially_refunded')) NOT VALID;
-- Run only when no college_rollover_uses row names a seat batch (the key would fail): delete those uses (and void their invoices) first.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'college_rollover_uses_order_id_fkey') THEN
    ALTER TABLE "college_rollover_uses" ADD CONSTRAINT "college_rollover_uses_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "college_drive_orders" ("id") DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;
DELETE FROM "_ft_migrations" WHERE "name" = '0066_manual_invoice_void.sql';
