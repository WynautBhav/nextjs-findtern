// Admin decides a timesheet surplus (lib/employer-credit.ts): roll over, refund, or dismiss. Pure SQL over a pg client, so it tests with a fake.
import { orderForMonth } from "../employer-credit.ts";
import { hoursRefundedOn } from "../admin/finance/employer-hours-refund.ts";
import { settledOrders } from "../refund-accounting.ts";
import { AUDIT_SQL, recordManualEmployerRefund, type QueryClient } from "./employer-refund.ts";

export type ResolveInput =
  | { creditId: string; actorId: string; action: "rollover" }
  | { creditId: string; actorId: string; action: "dismiss"; reason: string }
  | { creditId: string; actorId: string; action: "refund"; referenceId: string; refundedOn: string; reason?: string };

export type ResolveOutcome =
  | { kind: "done"; status: "rolled_over" | "refunded" | "dismissed"; orderRowId?: string }
  | { kind: "not_found" | "already" | "invalid" }
  | { kind: "refused"; error: string };

const REFUSAL: Record<string, string> = {
  over_refundable: "That is more than is left to refund on the order that paid this month.",
  wrong_currency: "The order that paid this month is in another currency.",
  not_paid: "The order that paid this month is not paid.",
  invalid: "A bank reference and a refund date (not in the future) are required.",
  duplicate: "This surplus was already refunded.",
  not_found: "The order that paid this month was not found.",
  hours: "This month was already refunded for hours not worked (Billing › Employers › Refunds).",
};

/**
 * One transaction: the credit row is locked and must still be pending, so a double click or two admins decide it once.
 * A refund goes through the same manual-refund step (and cap) as Orders > Record refund, against the order that paid
 * that month; if that refund is refused the row stays pending.
 */
export async function resolveEmployerCredit(c: QueryClient, input: ResolveInput): Promise<ResolveOutcome> {
  if (input.action === "dismiss" && !input.reason?.trim()) return { kind: "invalid" };
  if (input.action === "refund" && (!input.referenceId?.trim() || !input.refundedOn)) return { kind: "invalid" };
  const found = await c.query(
    `SELECT id, employer_id, proposal_id, month_index, currency, amount_minor, status, parent_id FROM employer_credits WHERE id = $1 LIMIT 1 FOR UPDATE`,
    [input.creditId],
  );
  const row = found.rows[0];
  if (!row) return { kind: "not_found" };
  if (row.status !== "pending") return { kind: "already" };
  const amountMinor = Number(row.amount_minor);
  const currency = String(row.currency);
  const meta: Record<string, unknown> = { employerId: row.employer_id, proposalId: row.proposal_id, month: Number(row.month_index), amountMinor, currency };

  let status: "rolled_over" | "refunded" | "dismissed" = "rolled_over";
  let orderRowId: string | null = null;
  let reason: string | null = null;
  let referenceId: string | null = null;

  // Roll over and refund both give the month back: lock the company's orders (the hours-refund path takes the same
  // locks, credits then orders) and refuse a month Billing › Employers › Refunds already refunded for hours.
  let paidBy: { id: string } | null = null;
  if (input.action !== "dismiss") {
    const list = await c.query(
      `SELECT id, status, amount_minor, currency, raw, paid_at FROM employer_payments WHERE employer_id = $1 AND status IN ('paid', 'refunded', 'partially_refunded') ORDER BY id FOR UPDATE`,
      [row.employer_id],
    );
    const orders = settledOrders(list.rows.map((o) => ({ id: String(o.id), status: String(o.status), amountMinor: Number(o.amount_minor), currency: String(o.currency), raw: o.raw, paidAt: o.paid_at as Date | null })));
    const month = orderForMonth(String(row.proposal_id), Number(row.month_index), orders);
    if (hoursRefundedOn(month, String(row.proposal_id), Number(row.month_index))) return { kind: "refused", error: REFUSAL.hours };
    paidBy = month;
  }

  if (input.action === "dismiss") {
    status = "dismissed";
    reason = input.reason.trim();
  } else if (input.action === "refund") {
    status = "refunded";
    referenceId = input.referenceId.trim();
    reason = input.reason?.trim() || `Timesheet surplus, month ${row.month_index}`;
    if (!paidBy) return { kind: "refused", error: REFUSAL.not_found };
    const out = await recordManualEmployerRefund(
      c,
      { orderRowId: paidBy.id, amountMinor, currency, referenceId, refundedOn: input.refundedOn, reason, actorId: input.actorId, key: `credit_${row.id}` },
      { extra: { creditId: row.id } },
    );
    if (out.kind !== "recorded") return { kind: "refused", error: REFUSAL[out.kind] ?? "The refund could not be recorded." };
    orderRowId = paidBy.id;
  }

  await c.query(
    `UPDATE employer_credits SET status = $2, resolved_by = $3, resolved_at = now(), reason = $4, reference_id = $5, applied_payment_id = $6, updated_at = now() WHERE id = $1 AND status = 'pending'`,
    [row.id, status, input.actorId, reason, referenceId, orderRowId],
  );
  await c.query(AUDIT_SQL, [
    input.actorId, `credit.${status}`, "employer_credit", row.id,
    JSON.stringify({ ...meta, ...(reason ? { reason } : {}), ...(referenceId ? { referenceId } : {}), ...(orderRowId ? { orderRowId } : {}) }),
  ]);
  return { kind: "done", status, ...(orderRowId ? { orderRowId } : {}) };
}
