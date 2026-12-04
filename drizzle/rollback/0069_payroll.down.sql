-- Rollback of drizzle/0069_payroll.sql. Never picked up by scripts/migrate.ts (subfolder). Drops the payroll tables (their invoices stay in employer_payments).
SET LOCAL lock_timeout = '10s';
DROP TABLE IF EXISTS "payroll_months";
DROP TABLE IF EXISTS "payrolls";
DELETE FROM "_ft_migrations" WHERE "name" = '0069_payroll.sql';
