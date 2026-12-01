-- Hand-written (owner, 1 Dec 2026). Additive: timesheet surplus owed back to an employer (billing audit item 2.4).
-- When an employer approves a month that was already paid with fewer hours than it paid for, a row is written here
-- (status pending). Admin rolls it over (it comes off the employer's next payment, consumed once: applied_payment_id)
-- or refunds it (a manual refund on the order that paid the month: applied_payment_id + reference_id), or dismisses
-- it with a reason. A credit used in part is cut to the part used and the rest is a new row (parent_id).
-- One original row per hire month: the partial unique index. Idempotent.
-- Rollback: rollback/0063_employer_credits.down.sql.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "employer_credits" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "employer_id" varchar NOT NULL,
  "proposal_id" varchar NOT NULL,
  "timesheet_id" varchar,
  "month_index" integer NOT NULL,
  "month_start" text,
  "currency" text NOT NULL,
  "hours_paid" numeric(8, 2) NOT NULL,
  "hours_worked" numeric(8, 2) NOT NULL,
  "rate_minor" integer NOT NULL,
  "amount_minor" integer NOT NULL,
  "gst_minor" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'pending',
  "parent_id" varchar,
  "resolved_by" varchar,
  "resolved_at" timestamp,
  "applied_payment_id" varchar,
  "reference_id" text,
  "reason" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "employer_credits_status_chk" CHECK ("status" IN ('pending', 'rolled_over', 'refunded', 'dismissed')),
  CONSTRAINT "employer_credits_amount_chk" CHECK ("amount_minor" > 0 AND "gst_minor" >= 0),
  CONSTRAINT "employer_credits_currency_chk" CHECK ("currency" IN ('INR', 'USD'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "employer_credits_month_unique" ON "employer_credits" ("proposal_id", "month_index") WHERE "parent_id" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "employer_credits_employer_idx" ON "employer_credits" ("employer_id", "status");
--> statement-breakpoint
-- Foreign keys, as lib/db/integrity.ts lists them (deferrable, checked at commit, like 0061's).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employer_credits_employer_id_fkey') THEN
    ALTER TABLE "employer_credits" ADD CONSTRAINT "employer_credits_employer_id_fkey" FOREIGN KEY ("employer_id") REFERENCES "employers" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employer_credits_proposal_id_fkey') THEN
    ALTER TABLE "employer_credits" ADD CONSTRAINT "employer_credits_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employer_credits_timesheet_id_fkey') THEN
    ALTER TABLE "employer_credits" ADD CONSTRAINT "employer_credits_timesheet_id_fkey" FOREIGN KEY ("timesheet_id") REFERENCES "timesheets" ("id") ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employer_credits_parent_id_fkey') THEN
    ALTER TABLE "employer_credits" ADD CONSTRAINT "employer_credits_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "employer_credits" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employer_credits_applied_payment_id_fkey') THEN
    ALTER TABLE "employer_credits" ADD CONSTRAINT "employer_credits_applied_payment_id_fkey" FOREIGN KEY ("applied_payment_id") REFERENCES "employer_payments" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;
