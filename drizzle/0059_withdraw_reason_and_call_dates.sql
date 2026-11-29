-- Hand-written (owner, 29 Nov). Two additive changes, nothing existing is rewritten or deleted.
--  1. proposal_withdrawals: why an offer was withdrawn. The employer must give a reason (staff may); admins read it on
--     Pipeline > Expired reasons > Withdrawn. Its own table, never a column on proposals, so no candidate-facing read of
--     a proposal row can carry it. One row per proposal (a withdrawn offer never reopens).
--  2. admin_follow_ups.called_at: the day the call happened, editable by the admin. NULL = the row's created_at.
-- Idempotent. Rollback: rollback/0059_withdraw_reason_and_call_dates.down.sql.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proposal_withdrawals" (
  "proposal_id" varchar PRIMARY KEY,
  "reason" text NOT NULL,
  "by_role" text NOT NULL,
  "by_id" varchar NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "proposal_withdrawals_role_chk" CHECK ("by_role" IN ('employer', 'admin')),
  CONSTRAINT "proposal_withdrawals_reason_chk" CHECK (char_length("reason") BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "admin_follow_ups" ADD COLUMN IF NOT EXISTS "called_at" timestamp;
