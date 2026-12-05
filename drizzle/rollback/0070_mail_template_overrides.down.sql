-- Rollback of drizzle/0070_mail_template_overrides.sql. Never picked up by scripts/migrate.ts (subfolder). Every email goes back to its default words.
SET LOCAL lock_timeout = '10s';
DROP TABLE IF EXISTS "mail_template_overrides";
DELETE FROM "_ft_migrations" WHERE "name" = '0070_mail_template_overrides.sql';
