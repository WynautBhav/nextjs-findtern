-- Hand-written (owner sketch, 4 Dec 2026, Billing › Employers › Promo codes): an employer promo code is for one product
-- (hiring fee, stipend, full-time conversion, Findtern Pro) and is either open to every employer (up to max uses) or limited
-- to picked employers (owner: "give both options"). Codes are unique ignoring case and outer spaces. Additive and idempotent:
-- old codes keep product NULL (they apply as before). Rollback: rollback/0068_employer_promo_product.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
ALTER TABLE "promo_codes" ADD COLUMN IF NOT EXISTS "product" text;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'promo_codes_product_check') THEN
    ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_product_check" CHECK ("product" IS NULL OR "product" IN ('hiring_fee', 'stipend', 'fulltime_conversion', 'pro')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "promo_code_employers" (
  "promo_code_id" varchar NOT NULL,
  "employer_id" varchar NOT NULL,
  "created_at" timestamp DEFAULT now(),
  CONSTRAINT promo_code_employers_pkey PRIMARY KEY ("promo_code_id", "employer_id"),
  CONSTRAINT promo_code_employers_promo_code_id_fkey FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE CASCADE,
  CONSTRAINT promo_code_employers_employer_id_fkey FOREIGN KEY ("employer_id") REFERENCES "employers"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "promo_code_employers_employer_idx" ON "promo_code_employers" ("employer_id");
--> statement-breakpoint
-- Case-insensitive uniqueness. If old rows already clash (e.g. SAVE10 and save10) the index is skipped with a notice and the
-- create/edit route still refuses a clash; clean the pair up and re-run to add it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'promo_codes_code_ci_unique') THEN
    BEGIN
      CREATE UNIQUE INDEX "promo_codes_code_ci_unique" ON "promo_codes" (lower(btrim("code")));
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE 'promo_codes_code_ci_unique not created: existing codes clash ignoring case';
    END;
  END IF;
END $$;
