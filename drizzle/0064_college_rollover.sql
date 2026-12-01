-- Hand-written (owner rule, 1 Dec 2026): an admin can roll a college's bonus balance over to its next order. A rollover is
-- a wallet debit (kind 'rollover', negative); the order that uses it is recorded in college_rollover_uses, one row per
-- order, so a credit is consumed once and the invoice can say where it came from. Idempotent. Rollback: rollback/0064_college_rollover.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
-- The wallet had no check on kind (only the two partial indexes). NOT VALID: new writes are checked, old rows never fail the deploy.
ALTER TABLE "college_wallet_entries" DROP CONSTRAINT IF EXISTS "college_wallet_kind_check";
--> statement-breakpoint
ALTER TABLE "college_wallet_entries" ADD CONSTRAINT "college_wallet_kind_check" CHECK ("kind" IN ('incentive', 'adjustment', 'payout', 'rollover')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "college_wallet_entries" DROP CONSTRAINT IF EXISTS "college_wallet_rollover_negative";
--> statement-breakpoint
ALTER TABLE "college_wallet_entries" ADD CONSTRAINT "college_wallet_rollover_negative" CHECK ("kind" <> 'rollover' OR "amount_minor" < 0) NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "college_wallet_entries" VALIDATE CONSTRAINT "college_wallet_kind_check";
EXCEPTION WHEN others THEN
  RAISE NOTICE 'college_wallet_kind_check stays NOT VALID: an old wallet row has another kind (new writes are still checked)';
END $$;
--> statement-breakpoint
DO $$
BEGIN
  ALTER TABLE "college_wallet_entries" VALIDATE CONSTRAINT "college_wallet_rollover_negative";
EXCEPTION WHEN others THEN
  RAISE NOTICE 'college_wallet_rollover_negative stays NOT VALID';
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "college_rollover_uses" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "college_id" varchar NOT NULL,
  "order_id" varchar NOT NULL,
  "amount_minor" integer NOT NULL CHECK ("amount_minor" > 0),
  "created_by" varchar,
  "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- One use per order: an order is credited once.
CREATE UNIQUE INDEX IF NOT EXISTS "college_rollover_uses_order_unique" ON "college_rollover_uses" ("order_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "college_rollover_uses_college_idx" ON "college_rollover_uses" ("college_id");
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'college_rollover_uses_college_id_fkey') THEN
    ALTER TABLE "college_rollover_uses" ADD CONSTRAINT "college_rollover_uses_college_id_fkey" FOREIGN KEY ("college_id") REFERENCES "colleges" ("id") DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'college_rollover_uses_order_id_fkey') THEN
    ALTER TABLE "college_rollover_uses" ADD CONSTRAINT "college_rollover_uses_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "college_drive_orders" ("id") DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;
