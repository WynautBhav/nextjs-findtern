-- Hand-written (owner, 1 Dec 2026). Guaranteed Internship refund: the day the student's AI interview score first went live
-- starts the guarantee window (GUARANTEE_MONTHS, lib/guarantee.ts). Written by afterRatingsSaved on the first live score and never
-- overwritten. Idempotent. Rollback: rollback/0062_guarantee_refund.down.sql.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "intern_onboarding" ADD COLUMN IF NOT EXISTS "ai_score_live_at" timestamp with time zone;
--> statement-breakpoint
-- Backfill the newest onboarding row of every student who already has a live score. Their date is the chosen slot of the
-- latest AI interview (admin/scope.ts aiInterviewAt), else that interview's creation, else the row's last change.
UPDATE "intern_onboarding" o
   SET "ai_score_live_at" = coalesce(
         (SELECT (CASE i.selected_slot WHEN 1 THEN i.slot1 WHEN 2 THEN i.slot2 WHEN 3 THEN i.slot3 END) AT TIME ZONE 'UTC'
            FROM interviews i LEFT JOIN employers e ON e.id = i.employer_id
           WHERE i.intern_id = o.user_id AND (i.employer_id = 'admin' OR lower(e.company_email) = 'ai-interview@findtern.ai')
           ORDER BY i.created_at DESC NULLS LAST LIMIT 1),
         (SELECT i.created_at AT TIME ZONE 'UTC'
            FROM interviews i LEFT JOIN employers e ON e.id = i.employer_id
           WHERE i.intern_id = o.user_id AND (i.employer_id = 'admin' OR lower(e.company_email) = 'ai-interview@findtern.ai')
           ORDER BY i.created_at DESC NULLS LAST LIMIT 1),
         o."updated_at" AT TIME ZONE 'UTC',
         o."created_at" AT TIME ZONE 'UTC')
 WHERE o."ai_score_live_at" IS NULL
   AND jsonb_typeof(o."extra_data"->'findternScore') = 'number'
   AND (o."extra_data"->>'findternScore')::float8 > 0
   AND o."id" = (SELECT x.id FROM intern_onboarding x WHERE x.user_id = o.user_id ORDER BY x.created_at DESC NULLS LAST, x.id DESC LIMIT 1);
