import { sql, type SQL } from "drizzle-orm";

/** SQL twin of `approvalOf` (approval-status.ts); `extraDataCol` is the extra_data column or any jsonb expression. */
export function approvalSql(extraDataCol: SQL | { name: string }): SQL<string> {
  return sql<string>`COALESCE(CASE WHEN jsonb_typeof(${extraDataCol}->'approvalStatus') = 'string' THEN NULLIF(regexp_replace(${extraDataCol}->>'approvalStatus', '^\\s+|\\s+$', '', 'g'), '') END, 'Approved')`;
}
