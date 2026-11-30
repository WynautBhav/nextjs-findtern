/**
 * The one meaning of intern_onboarding.extra_data.approvalStatus. Real onboarding never writes the key (only the admin
 * approval route and the live-score auto approval do), so a missing, empty or non-string value is Approved, as employers
 * and colleges always read it. An explicit 'Pending' / 'Rejected' keeps its meaning.
 * No imports, so client components can use it. SQL twin: `approvalSql` (approval-status-sql.ts); change both together.
 */
export function approvalOf(extra: Record<string, unknown> | null | undefined): string {
  const v = extra?.approvalStatus;
  return (typeof v === "string" && v.trim()) || "Approved";
}
