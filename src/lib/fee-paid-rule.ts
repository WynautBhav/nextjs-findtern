/**
 * The one "activation fee paid" rule, for raw-SQL queries (pg strings): a `paid` intern_payments row, or the legacy
 * `extra_data.payment.isPaid` flag (boolean true or the string "true"; `->>` reads both as 'true'). Same rule as
 * `isInternPaid` (payments.ts) and `feePaidSql` (fee-paid-sql.ts). `userExpr` is a SQL expression for the intern id
 * (a column or a $n placeholder), never user text. Pure, no imports.
 */
export function feePaidRawSql(userExpr: string): string {
  return `(EXISTS (SELECT 1 FROM intern_payments fp_pay WHERE fp_pay.intern_id = ${userExpr} AND fp_pay.status = 'paid')
    OR EXISTS (SELECT 1 FROM intern_onboarding fp_ob WHERE fp_ob.user_id = ${userExpr} AND ${LEGACY_FLAG_RAW("fp_ob.extra_data")}))`;
}

/** The legacy flag half alone, on an `extra_data` column expression. */
export const LEGACY_FLAG_RAW = (extraDataExpr: string) => `coalesce(${extraDataExpr}->'payment'->>'isPaid', '') = 'true'`;
