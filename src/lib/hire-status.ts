/**
 * Is this placement a hire? Status "hired" is the normal mark, but a row can
 * carry `hiredAt` with an older status (seeded rows, and any migrated legacy
 * row written before the status was normalised). Either one counts, and so does a
 * finished internship (`completed`), so a
 * real hire never shows the intern "Hidden company" or masks the intern from
 * the company that hired them. The SQL twin is `hiredProposalSql` in
 * employer-visibility.
 */
/** The statuses that are a hire on their own: hired, and completed (the internship finished; it was a hire first). */
export const HIRED_STATUSES = ["hired", "completed"] as const;

export function isHiredProposal(p: { status?: string | null; hiredAt?: Date | string | null }): boolean {
  return (HIRED_STATUSES as readonly string[]).includes((p.status ?? "").toLowerCase()) || Boolean(p.hiredAt);
}

/**
 * Working right now under this placement: status "hired" (paid, not yet finished). Not "completed" (the internship
 * ended) and not a row with only a hire date. Use it for things that only apply while the hire runs (timesheets, stipend
 * dues and reminders, payroll, a full-time offer to "an intern you hired"); count hires with `isHiredProposal`.
 * SQL twin: `activeHireWhere` (admin/scope.ts).
 */
export const ACTIVE_HIRE_STATUS = "hired";

export function isActiveHire(p: { status?: string | null }): boolean {
  return (p.status ?? "").toLowerCase() === ACTIVE_HIRE_STATUS;
}
