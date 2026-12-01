-- Rollback of drizzle/0065_credit_notes.sql. Never picked up by scripts/migrate.ts (subfolder).
-- Drops the credit notes and their counter (only ever written by this release). Refund entries keep the credit note number as text.
SET LOCAL lock_timeout = '5s';
DROP TABLE IF EXISTS "credit_notes";
DROP TABLE IF EXISTS "credit_note_counters";
DELETE FROM "_ft_migrations" WHERE "name" = '0065_credit_notes.sql';
