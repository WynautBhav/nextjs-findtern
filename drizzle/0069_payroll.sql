-- Hand-written (owner brief, 4 Dec 2026, Billing › Employers › Payroll): payroll engagements an admin creates (employer +
-- candidate + CTC + consulting fee + three monthly days) and one row per engagement month with the actual dates, salary paid
-- and the invoice sent. Additive and idempotent. Rollback: rollback/0069_payroll.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payrolls" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "employer_id" varchar NOT NULL,
  "candidate_id" varchar NOT NULL,
  "currency" text NOT NULL,
  "annual_ctc_minor" bigint NOT NULL,
  "fee_bps" integer NOT NULL,
  "timesheet_day" integer NOT NULL,
  "employer_transfer_day" integer NOT NULL,
  "candidate_payout_day" integer NOT NULL,
  "start_date" date NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "deactivated_at" timestamp,
  "deactivated_reason" text,
  "created_by" varchar,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now(),
  CONSTRAINT "payrolls_status_check" CHECK ("status" IN ('active','inactive')),
  CONSTRAINT "payrolls_currency_check" CHECK ("currency" IN ('INR','USD')),
  CONSTRAINT "payrolls_ctc_check" CHECK ("annual_ctc_minor" > 0),
  CONSTRAINT "payrolls_fee_check" CHECK ("fee_bps" >= 0 AND "fee_bps" <= 10000),
  CONSTRAINT "payrolls_days_check" CHECK ("timesheet_day" BETWEEN 1 AND 31 AND "employer_transfer_day" BETWEEN 1 AND 31 AND "candidate_payout_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payrolls_employer_id_idx" ON "payrolls" ("employer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payrolls_candidate_id_idx" ON "payrolls" ("candidate_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payroll_months" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payroll_id" varchar NOT NULL,
  "month" date NOT NULL,
  "timesheet_submitted_on" date,
  "employer_received_on" date,
  "candidate_paid_on" date,
  "salary_paid_minor" bigint,
  "invoice_payment_id" varchar,
  "invoice_sent_at" timestamp,
  "last_follow_up_at" timestamp,
  "nudge_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp DEFAULT now(),
  "updated_at" timestamp DEFAULT now(),
  CONSTRAINT "payroll_months_salary_check" CHECK ("salary_paid_minor" IS NULL OR "salary_paid_minor" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_months_payroll_month_unique" ON "payroll_months" ("payroll_id", "month");
--> statement-breakpoint
-- Foreign keys (src/lib/db/integrity.ts), checked at commit; scripts/integrity-ensure.sql re-adds any that is missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payrolls_employer_id_fkey') THEN
    ALTER TABLE "payrolls" ADD CONSTRAINT "payrolls_employer_id_fkey" FOREIGN KEY ("employer_id") REFERENCES "employers" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payrolls_candidate_id_fkey') THEN
    ALTER TABLE "payrolls" ADD CONSTRAINT "payrolls_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "users" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_months_payroll_id_fkey') THEN
    ALTER TABLE "payroll_months" ADD CONSTRAINT "payroll_months_payroll_id_fkey" FOREIGN KEY ("payroll_id") REFERENCES "payrolls" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_months_invoice_payment_id_fkey') THEN
    ALTER TABLE "payroll_months" ADD CONSTRAINT "payroll_months_invoice_payment_id_fkey" FOREIGN KEY ("invoice_payment_id") REFERENCES "employer_payments" ("id") ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "payrolls_one_active_per_pair" ON "payrolls" ("employer_id", "candidate_id") WHERE "status" = 'active';
