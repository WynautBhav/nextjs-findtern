-- Hand-written (owner brief, 5 Dec 2026, Admin › Mails): the admin's edits to the words of an automated email, one row per
-- template. `fields` maps a text ("subject", "lines.0", "cta") to {base, text}: the default it was written on and the new
-- words. No row = the default in code. Additive and idempotent. Rollback: rollback/0070_mail_template_overrides.down.sql.
SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_template_overrides" (
  "template_key" text PRIMARY KEY NOT NULL,
  "fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" varchar,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "mail_template_overrides_fields_check" CHECK (jsonb_typeof("fields") = 'object')
);
