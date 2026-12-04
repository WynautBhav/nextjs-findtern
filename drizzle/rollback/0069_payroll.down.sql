-- Rollback of drizzle/0069_payroll.sql. Drops the payroll tables (their invoices stay in employer_payments).
DROP TABLE IF EXISTS "payroll_months";
DROP TABLE IF EXISTS "payrolls";
