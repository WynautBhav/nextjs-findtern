// Billing › Employers › Refunds: record an hours refund (and optionally end the contract). Pure SQL over a pg client, so it tests with a fake.
import { ACTIVE_HIRE_STATUS, isActiveHire } from "../hire-status.ts";
import { parseOffer } from "../offer.ts";
import { hoursRefundKey, hoursRefundRows, hoursUpfrontKey, type HoursRefundRow } from "../admin/finance/employer-hours-refund.ts";
import { AUDIT_SQL, recordManualEmployerRefund, type QueryClient } from "./employer-refund.ts";

export type HoursRefundInput = {
  proposalId: string;
  /** The engagement month the admin saw; must still be the current one. */
  month: number;
  /** 0 only with endContract (end without a refund). */
  amountMinor: number;
  /** The bank / payment reference; required with an amount. */
  referenceId: string;
  endContract: boolean;
  /** Why the contract ends; required with endContract. */
  reason: string;
  actorId: string;
  /** YYYY-MM-DD (India) the refund is dated and the rows are worked out for. */
  today: string;
  /** Issue the GST credit note in the same step (the route always does; tests turn it off). */
  issueCreditNote: boolean;
};

export type HoursRefundOutcome =
  | { kind: "done"; refundedMinor: number; ended: boolean; creditNote: string | null }
  | { kind: "refused"; status: number; error: string };

const no = (status: number, error: string): HoursRefundOutcome => ({ kind: "refused", status, error });

const REFUND_REFUSAL: Record<string, [number, string]> = {
  over_refundable: [409, "That is more than is left to refund on the order that paid this month."],
  wrong_currency: [409, "The order that paid this month is in another currency."],
  not_paid: [409, "The order that paid this month is not paid."],
  duplicate: [409, "This month was already refunded."],
  invalid: [400, "A payment reference is required."],
  not_found: [404, "The order that paid this month was not found."],
  credit_note_refused: [409, "The refund was not recorded: its credit note could not be issued."],
};

/**
 * One transaction. The hire is locked and its current month worked out again from the DB (never from the form), so the
 * amount is capped at what that month was charged, a month refunded once (here or as a timesheet credit) is refused, and
 * a stale form (the month rolled over) is refused. The refund goes through the same capped, audited manual-refund step as
 * Orders › Record refund, keyed per hire-month. A pending timesheet credit for the month is settled by it. Ending the
 * contract marks the hire completed with `ended_at` (so no further months bill and no completion bonus is due) in the
 * same step.
 */
export async function recordHoursRefund(c: QueryClient, input: HoursRefundInput): Promise<HoursRefundOutcome> {
  const reason = input.reason.trim();
  const reference = input.referenceId.trim();
  if (input.endContract && reason.length < 3) return no(400, "Give a reason for ending the contract.");
  if (input.amountMinor > 0 && !reference) return no(400, "A payment reference is required.");
  if (input.amountMinor <= 0 && !input.endContract) return no(400, "Enter an amount to refund.");

  const found = await c.query(
    `SELECT p.id, p.status, p.employer_id, p.offer_details, p.currency, p.hired_at, p.ended_at, e.company_name FROM proposals p JOIN employers e ON e.id = p.employer_id WHERE p.id = $1 LIMIT 1 FOR UPDATE OF p`,
    [input.proposalId],
  );
  const p = found.rows[0];
  if (!p) return no(404, "Engagement not found.");
  if (!isActiveHire({ status: p.status as string | null }) || p.ended_at) return no(409, "This engagement is not running.");
  const offer = parseOffer(p.offer_details, (p.currency as string | null) ?? null);
  if (offer.fullTime) return no(409, "Full-time hires have no hours to refund.");

  const employerId = String(p.employer_id);
  // Lock order: hire, then its credits, then the company's orders, the same order the timesheet-credit path takes
  // (resolveEmployerCredit), so the two serialise instead of both refunding one month, and never deadlock.
  const credits = await c.query(`SELECT id, proposal_id, month_index, status, amount_minor FROM employer_credits WHERE proposal_id = $1 ORDER BY id FOR UPDATE`, [input.proposalId]);
  const orders = await c.query(`SELECT id, employer_id, status, amount_minor, currency, raw, paid_at FROM employer_payments WHERE employer_id = $1 ORDER BY id FOR UPDATE`, [employerId]);
  const sheets = await c.query(`SELECT proposal_id, status, period_start, period_end, entries FROM timesheets WHERE proposal_id = $1`, [input.proposalId]);
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d));
  const [row]: HoursRefundRow[] = hoursRefundRows(
    [{ proposalId: input.proposalId, status: ACTIVE_HIRE_STATUS, employerId, company: String(p.company_name ?? ""), fpoc: null, email: null, phone: null, candidate: "", offer, offerDetails: p.offer_details, currency: (p.currency as string | null) ?? null, hiredAt: iso(p.hired_at) }],
    sheets.rows.map((s) => ({ proposalId: String(s.proposal_id), status: String(s.status), periodStart: iso(s.period_start) ?? "", periodEnd: iso(s.period_end) ?? "", entries: s.entries })),
    orders.rows.map((o) => ({ id: String(o.id), employerId, status: String(o.status), amountMinor: Number(o.amount_minor), currency: String(o.currency), raw: o.raw, paidAt: iso(o.paid_at) })),
    credits.rows.map((x) => ({ proposalId: String(x.proposal_id), monthIndex: Number(x.month_index), status: String(x.status), amountMinor: Number(x.amount_minor ?? 0) })),
    input.today,
  );
  if (!row || row.month !== input.month) return no(409, "The month changed since you opened this. Reload and try again.");

  let refundedMinor = 0;
  let creditNote: string | null = null;
  if (input.amountMinor > 0) {
    const upfront = row.plan === "upfront";
    if (row.state === "refunded") return no(409, upfront ? "This contract's unworked hours were already refunded." : "This month was already refunded.");
    // Refund only waits for the month's timesheets; ending the contract settles the month now, unworked days included.
    if (row.state === "waiting" && !input.endContract) return no(409, "This month's timesheets are not all approved yet.");
    if (row.paidMinor == null || !row.orderRowId) return no(409, "The company has not paid this month, so there is nothing to refund.");
    // Never more than was paid less what was already given back for this hire (upfront: earlier month refunds and credits too).
    if (input.amountMinor > row.refundCapMinor) return no(409, upfront ? "That is more than is left to refund on this contract." : "That is more than this month was charged.");
    const hours = `${row.workedHours} of ${row.expectedHours} h${upfront ? " over the contract" : ""}`;
    const why = input.endContract ? `Contract ended, ${upfront ? "upfront contract" : `month ${row.month}`}: ${reason}` : upfront ? `Hours not worked, upfront contract (${hours})` : `Hours not worked, month ${row.month} (${hours})`;
    const out = await recordManualEmployerRefund(
      c,
      { orderRowId: row.orderRowId, amountMinor: input.amountMinor, currency: row.currency, referenceId: reference, refundedOn: input.today, reason: why, actorId: input.actorId, key: upfront ? hoursUpfrontKey(input.proposalId) : hoursRefundKey(input.proposalId, row.month), issueCreditNote: input.issueCreditNote },
      { action: "refund.employer_hours", extra: { proposalId: input.proposalId, plan: row.plan, month: row.month, expectedHours: row.expectedHours, fixedOffHours: row.fixedOffHours, workedHours: row.workedHours, paidLeaveHours: row.paidLeaveHours, suggestedMinor: row.refundMinor } },
    );
    if (out.kind !== "recorded") {
      const [status, error] = REFUND_REFUSAL[out.kind] ?? [400, "The refund could not be recorded."];
      return no(status, error);
    }
    refundedMinor = input.amountMinor;
    creditNote = out.entry.creditNote ?? null;
    // A timesheet credit still pending for this month is settled by this refund, so it is never paid twice.
    const pending = upfront ? null : credits.rows.find((x) => Number(x.month_index) === row.month && x.status === "pending");
    if (pending) {
      await c.query(
        `UPDATE employer_credits SET status = 'refunded', resolved_by = $2, resolved_at = now(), reason = $3, reference_id = $4, applied_payment_id = $5, updated_at = now() WHERE id = $1 AND status = 'pending'`,
        [pending.id, input.actorId, "Settled by an hours refund", reference, row.orderRowId],
      );
    }
  }

  if (input.endContract) {
    // Only while still running (the row is locked above): "completed" keeps it a hire (isHiredProposal) but stops its dues.
    await c.query(`UPDATE proposals SET status = 'completed', ended_at = now(), ended_reason = $2, updated_at = now() WHERE id = $1 AND status = $3`, [input.proposalId, reason, ACTIVE_HIRE_STATUS]);
    await c.query(AUDIT_SQL, [input.actorId, "proposal.ended", "proposal", input.proposalId, JSON.stringify({ employerId, month: row.month, reason, refundedMinor, currency: row.currency })]);
  }
  return { kind: "done", refundedMinor, ended: input.endContract, creditNote };
}
