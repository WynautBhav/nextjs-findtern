import { sql, type SQL } from "drizzle-orm";

import { schema } from "./db";

/**
 * SQL twin of `isInternPaid` (payments.ts): a `paid` intern_payments row
 * (promo, ₹0 and admin "Mark activation paid" rows included) or legacy `extra_data.payment.isPaid`
 * (boolean true or the string "true": `->>` yields 'true' for both, and isInternPaid accepts both).
 */
export function feePaidSql(userIdCol: SQL | { name: string }, extraDataCol: SQL | { name: string }): SQL<boolean> {
  return sql<boolean>`(EXISTS (SELECT 1 FROM ${schema.internPayments} ip WHERE ip.intern_id = ${userIdCol} AND ip.status = 'paid')
    OR ${legacyFeeFlagSql(extraDataCol)})`;
}

/** The legacy flag half alone (an intern the app unlocked by the flag, with no payment row). */
export function legacyFeeFlagSql(extraDataCol: SQL | { name: string }): SQL<boolean> {
  // Same text as LEGACY_FLAG_RAW (fee-paid-rule.ts), with the column bound by Drizzle.
  return sql<boolean>`coalesce(${extraDataCol}->'payment'->>'isPaid', '') = 'true'`;
}
