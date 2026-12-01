-- Hand-written (owner, 1 Dec 2026). Additive: GST credit notes, their own series CN-DDMMYY-NN with one counter per financial year.
-- A credit note reverses part or all of ONE issued invoice (an employer order, an intern fee or a college seat batch). The GST
-- split is stored on the row (taken from the original invoice's buyer), and the total of issued notes against one invoice is
-- capped at its amount in code, under a row lock on that invoice. A void note keeps its number and stops counting.
-- party_id / against_id / refund_id point at different tables by type, so they carry no foreign key (integrity.ts says why).
-- Idempotent. Rollback: rollback/0065_credit_notes.down.sql.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "credit_note_counters" (
  "fy" text PRIMARY KEY,
  "last" integer NOT NULL DEFAULT 0,
  "updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "credit_notes" (
  "id" varchar PRIMARY KEY DEFAULT gen_random_uuid(),
  "number" text NOT NULL,
  "fy" text NOT NULL,
  "party_type" text NOT NULL,
  "party_id" varchar NOT NULL,
  "against_kind" text NOT NULL,
  "against_id" varchar NOT NULL,
  "against_invoice_number" text,
  "currency" text NOT NULL,
  "amount_minor" integer NOT NULL,
  "base_minor" integer NOT NULL,
  "cgst_minor" integer NOT NULL DEFAULT 0,
  "sgst_minor" integer NOT NULL DEFAULT 0,
  "igst_minor" integer NOT NULL DEFAULT 0,
  "reason_code" text NOT NULL,
  "reason" text,
  "refund_id" varchar,
  "employer_credit_id" varchar,
  "idempotency_key" text,
  "status" text NOT NULL DEFAULT 'issued',
  "created_by" text NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "void_reason" text,
  "voided_by" text,
  "voided_at" timestamp,
  CONSTRAINT "credit_notes_party_type_chk" CHECK ("party_type" IN ('employer', 'intern', 'college')),
  CONSTRAINT "credit_notes_against_kind_chk" CHECK ("against_kind" IN ('employer_payment', 'intern_payment', 'college_seat_batch')),
  CONSTRAINT "credit_notes_currency_chk" CHECK ("currency" IN ('INR', 'USD')),
  CONSTRAINT "credit_notes_amount_chk" CHECK ("amount_minor" > 0 AND "base_minor" >= 0 AND "cgst_minor" >= 0 AND "sgst_minor" >= 0 AND "igst_minor" >= 0),
  CONSTRAINT "credit_notes_parts_chk" CHECK ("base_minor" + "cgst_minor" + "sgst_minor" + "igst_minor" = "amount_minor"),
  CONSTRAINT "credit_notes_reason_code_chk" CHECK ("reason_code" IN ('refund', 'timesheet_shortfall', 'early_termination', 'duplicate_payment', 'promo_adjustment', 'guarantee_refund', 'tax_correction', 'other')),
  CONSTRAINT "credit_notes_status_chk" CHECK ("status" IN ('issued', 'void'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "credit_notes_number_unique" ON "credit_notes" ("number");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "credit_notes_idempotency_unique" ON "credit_notes" ("idempotency_key") WHERE "idempotency_key" IS NOT NULL;
--> statement-breakpoint
-- One live credit note per refund: the number a refund shows is never ambiguous.
CREATE UNIQUE INDEX IF NOT EXISTS "credit_notes_refund_unique" ON "credit_notes" ("refund_id") WHERE "refund_id" IS NOT NULL AND "status" = 'issued';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_notes_against_idx" ON "credit_notes" ("against_kind", "against_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "credit_notes_party_idx" ON "credit_notes" ("party_type", "party_id", "created_at");
--> statement-breakpoint
-- Foreign key, as lib/db/integrity.ts lists it (deferrable, checked at commit, like 0061's).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'credit_notes_employer_credit_id_fkey') THEN
    ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_employer_credit_id_fkey" FOREIGN KEY ("employer_credit_id") REFERENCES "employer_credits" ("id") ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;
