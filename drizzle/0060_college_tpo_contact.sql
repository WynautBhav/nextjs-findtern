-- Hand-written (owner, 29 Nov). Additive: the placement officer (TPO) contact on a college, asked when an admin adds a
-- college and editable on its Details tab. Admin-only. Existing colleges keep NULL until someone fills them in.
-- Idempotent. Rollback: rollback/0060_college_tpo_contact.down.sql.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "colleges" ADD COLUMN IF NOT EXISTS "tpo_name" text;
--> statement-breakpoint
ALTER TABLE "colleges" ADD COLUMN IF NOT EXISTS "tpo_email" text;
--> statement-breakpoint
ALTER TABLE "colleges" ADD COLUMN IF NOT EXISTS "tpo_phone" text;
