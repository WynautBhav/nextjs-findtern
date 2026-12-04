// Records a Razorpay refund against the employer order it came out of. Pure SQL over a pg client, no pool, so it tests with a fake.
/** The one method used; a pg client satisfies it, and so does a test fake. */
export type QueryClient = { query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> };
import { issueCreditNote } from "../credit-notes/credit-notes-db.ts";
import { orderRefunds, planExtraRefundRecord, planManualExtraRefund, planManualRefund, planRefundRecord, type ExtraPlan, type ManualPlan, type ManualRefundRequest } from "../refund-accounting.ts";

export const WEBHOOK_ACTOR = "system:refund-webhook";
export const AUDIT_SQL = `INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, meta) VALUES ($1,$2,$3,$4,$5::jsonb)`;

export type EmployerRefundEvent = { id?: string; payment_id?: string; amount?: number; status?: string; created_at?: number };
export type EmployerRefundOutcome = "recorded" | "duplicate" | "over_paid" | "ignored" | "not_employer";

/**
 * Settles a verified refund.processed event for an employer order. The order keeps its status and amount (the
 * tax invoice stands); the refund is appended to `raw.refunds`, keyed by the gateway refund id, so a replayed
 * event changes nothing. Call inside one transaction: the row lock serialises two events for the same order.
 */
export async function recordEmployerRefund(c: QueryClient, entity: EmployerRefundEvent): Promise<EmployerRefundOutcome> {
  if (String(entity.status ?? "").toLowerCase() !== "processed") return "ignored";
  if (!entity.payment_id) return "not_employer";
  const found = await c.query(
    `SELECT id, status, amount_minor, currency, raw FROM employer_payments WHERE payment_id = $1 LIMIT 1 FOR UPDATE`,
    [entity.payment_id],
  );
  const row = found.rows[0];
  if (!row) return recordExtraRefund(c, entity);
  const plan = planRefundRecord({ status: String(row.status), amountMinor: Number(row.amount_minor), currency: String(row.currency), raw: row.raw }, entity);
  if (plan.kind !== "recorded") return plan.kind;
  const id = row.id as string;
  await c.query(`UPDATE employer_payments SET raw = $2::jsonb, updated_at = now() WHERE id = $1`, [id, JSON.stringify(plan.raw)]);
  // Same transaction as the change: the refund and its audit row land together or not at all.
  const after = orderRefunds({ status: String(row.status), amountMinor: Number(row.amount_minor), currency: String(row.currency), raw: plan.raw });
  await c.query(AUDIT_SQL, [
    WEBHOOK_ACTOR, "refund.employer_recorded", "employer_payments", id,
    JSON.stringify({ orderId: id, gatewayRefundId: entity.id, amountMinor: Math.round(Number(entity.amount)), currency: after.currency, refundedAfterMinor: after.refundedMinor, paidMinor: after.paidMinor, trigger: "razorpay webhook" }),
  ]);
  return "recorded";
}

export type ManualRefundInput = ManualRefundRequest & {
  orderRowId: string;
  /** Issue a GST credit note for this refund in the same transaction and put its number on the refund entry. Off unless the caller asks. */
  issueCreditNote?: boolean;
};
/** `credit_note_refused`: the refund was NOT recorded, because its credit note could not be issued (`reason` is the credit note outcome, e.g. over_cap with `leftMinor`). */
export type ManualRefundOutcome = ManualPlan | { kind: "not_found" } | { kind: "credit_note_refused"; reason: string; leftMinor?: number };

/**
 * Records a refund staff paid by bank transfer against one employer order (employer_payments.id). Call inside one
 * transaction: the row lock makes the cap check and the write one step, so two clicks (or two admins) at once can
 * never refund more than is left. The refund and its audit row land together or not at all.
 */
export async function recordManualEmployerRefund(c: QueryClient, input: ManualRefundInput, audit: { action?: string; extra?: Record<string, unknown> } = {}): Promise<ManualRefundOutcome> {
  const found = await c.query(`SELECT id, employer_id, status, amount_minor, currency, raw FROM employer_payments WHERE id = $1 LIMIT 1 FOR UPDATE`, [input.orderRowId]);
  const row = found.rows[0];
  if (!row) return { kind: "not_found" };
  const order = { status: String(row.status), amountMinor: Number(row.amount_minor), currency: String(row.currency), raw: row.raw };
  const plan = planManualRefund(order, input);
  if (plan.kind !== "recorded") return plan;
  if (input.issueCreditNote) {
    // Nothing is written before this succeeds, so a refusal leaves the order untouched.
    const cn = await issueCreditNote(
      c,
      { kind: "employer_payment", id: row.id as string, amountMinor: input.amountMinor, currency: order.currency, reasonCode: "refund", reason: input.reason, refundId: plan.entry.id, actorId: input.actorId, key: `refund_${input.key.trim()}` },
      { refundIsNew: true },
    );
    if (cn.kind !== "issued" && cn.kind !== "duplicate") return { kind: "credit_note_refused", reason: cn.kind, ...(cn.kind === "over_cap" ? { leftMinor: cn.leftMinor } : {}) };
    plan.entry.creditNote = cn.note.number; // the entry object is inside plan.raw.refunds
  }
  await c.query(`UPDATE employer_payments SET raw = $2::jsonb, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(plan.raw)]);
  await c.query(AUDIT_SQL, [
    input.actorId, audit.action ?? "refund.employer_manual", "employer_payments", row.id,
    JSON.stringify({
      orderRowId: row.id,
      employerId: row.employer_id,
      amountMinor: input.amountMinor,
      currency: order.currency.toUpperCase(),
      referenceId: input.referenceId.trim(),
      refundedOn: input.refundedOn,
      reason: input.reason.trim(),
      refundedAfterMinor: plan.refundedAfterMinor,
      paidMinor: plan.paidMinor,
      creditNote: plan.entry.creditNote ?? null,
      ...audit.extra,
    }),
  ]);
  return plan;
}

/** The SQL that finds (and locks) the order an extra payment belongs to: its duplicate or refused-amount list names the payment. */
const EXTRA_ORDER_SQL = `SELECT id, employer_id, status, amount_minor, currency, raw FROM employer_payments
  WHERE raw->'duplicatePayments' @> $1::jsonb OR raw->'amountMismatches' @> $1::jsonb LIMIT 1 FOR UPDATE`;
const extraKey = (paymentId: string) => JSON.stringify([{ paymentId }]);

/**
 * A gateway refund of an extra payment (a second payment for a paid order, or one refused for its amount): Razorpay
 * refunds it by that payment's own id, which is not the order's `payment_id`. Before this it matched no order and was
 * dropped. It goes on `raw.extraRefunds`, so the order's own net paid (revenue) does not move.
 */
async function recordExtraRefund(c: QueryClient, entity: EmployerRefundEvent): Promise<EmployerRefundOutcome> {
  const found = await c.query(EXTRA_ORDER_SQL, [extraKey(String(entity.payment_id))]);
  const row = found.rows[0];
  if (!row) return "not_employer";
  const plan = planExtraRefundRecord({ currency: String(row.currency), raw: row.raw }, entity);
  if (plan.kind === "duplicate") return "duplicate";
  if (plan.kind === "over_refundable") return "over_paid";
  if (plan.kind !== "recorded") return plan.kind === "not_extra" ? "not_employer" : "ignored";
  await c.query(`UPDATE employer_payments SET raw = $2::jsonb, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(plan.raw)]);
  await c.query(AUDIT_SQL, [
    WEBHOOK_ACTOR, "refund.employer_extra_recorded", "employer_payments", row.id,
    JSON.stringify({ orderId: row.id, paymentId: plan.payment.paymentId, kind: plan.payment.kind, gatewayRefundId: entity.id, amountMinor: plan.entry.amountMinor, currency: plan.payment.currency, leftAfterMinor: plan.leftAfterMinor, trigger: "razorpay webhook" }),
  ]);
  return "recorded";
}

export type ManualExtraOutcome = ExtraPlan | { kind: "not_found" };

/**
 * Staff returned an extra payment by bank transfer. Same lock-then-check-then-write step as `recordManualEmployerRefund`,
 * against that payment's own amount and currency. No credit note: an extra payment was never invoiced.
 */
export async function recordManualExtraRefund(c: QueryClient, input: ManualRefundRequest & { orderRowId: string; paymentId: string }): Promise<ManualExtraOutcome> {
  const found = await c.query(`SELECT id, employer_id, status, amount_minor, currency, raw FROM employer_payments WHERE id = $1 LIMIT 1 FOR UPDATE`, [input.orderRowId]);
  const row = found.rows[0];
  if (!row) return { kind: "not_found" };
  const plan = planManualExtraRefund({ currency: String(row.currency), raw: row.raw }, input);
  if (plan.kind !== "recorded") return plan;
  await c.query(`UPDATE employer_payments SET raw = $2::jsonb, updated_at = now() WHERE id = $1`, [row.id, JSON.stringify(plan.raw)]);
  await c.query(AUDIT_SQL, [
    input.actorId, "refund.employer_extra_manual", "employer_payments", row.id,
    JSON.stringify({
      orderRowId: row.id,
      employerId: row.employer_id,
      paymentId: plan.payment.paymentId,
      kind: plan.payment.kind,
      amountMinor: input.amountMinor,
      currency: plan.payment.currency,
      referenceId: input.referenceId.trim(),
      refundedOn: input.refundedOn,
      reason: input.reason.trim(),
      leftAfterMinor: plan.leftAfterMinor,
    }),
  ]);
  return plan;
}
