import { orderNotes } from "./billing-plan.ts";
import { splitGst } from "./gst.ts";

/**
 * Refund accounting for employer orders. Pure: no DB, no React.
 *
 * A refund is a separate contra record, never a reopened receivable: the order keeps the amount it was
 * paid, the refunds are listed beside it (`raw.refunds`, one entry per gateway refund id), and
 * net paid = paid - refunded. employer_payments has no refund column, so the list lives in the order's
 * `raw` jsonb like `receivedAt` does; a schema change is for the owner to decide.
 *
 * Status is derived from the amounts, not read from the label. Only a row with no amounts at all falls
 * back to its label (`labelOnly`), because that is all the row says.
 */

export type RefundEntry = {
  id: string;
  amountMinor: number;
  status: string;
  at?: string | null;
  creditNote?: string | null;
  /** Set on a refund staff recorded by hand ("manual"), with who, the bank reference and why. Absent on gateway refunds. */
  source?: string;
  reference?: string;
  reason?: string;
  actorId?: string;
};

type OrderLike = { status: string; amountMinor: number; currency: string; raw: unknown };

export type OrderRefundView = {
  paidMinor: number;
  refundedMinor: number;
  netMinor: number;
  currency: string;
  status: "paid" | "partially_refunded" | "refunded";
  /** Processed refunds, one per gateway refund id. */
  refunds: RefundEntry[];
  /** More was recorded as refunded than was paid; `refundedMinor` is capped at paid. */
  overRefunded: boolean;
  /** No refund amounts are recorded; the figures come from the status label alone. */
  labelOnly: boolean;
};

const SETTLED = new Set(["paid", "refunded", "partially_refunded"]);
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

/** Rows whose money was received: paid, and the two refund labels (the order was paid first). */
/** For SQL `IN (...)`: the statuses of rows whose money was received. */
export const SETTLED_STATUSES = ["paid", "refunded", "partially_refunded"];
export const isSettledStatus = (status: unknown): boolean => SETTLED.has(norm(status));

const rawOf = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {});

function entriesOf(raw: unknown): RefundEntry[] {
  const list = rawOf(raw).refunds;
  if (!Array.isArray(list)) return [];
  const out: RefundEntry[] = [];
  for (const x of list) {
    const e = rawOf(x);
    const id = String(e.id ?? "").trim();
    const amountMinor = Number(e.amountMinor);
    if (!id || !Number.isFinite(amountMinor) || amountMinor <= 0) continue;
    const entry: RefundEntry = { id, amountMinor: Math.round(amountMinor), status: norm(e.status), at: typeof e.at === "string" ? e.at : null, creditNote: typeof e.creditNote === "string" && e.creditNote.trim() ? e.creditNote.trim() : null };
    // A manual refund's facts ride along, so rewriting the list (a later gateway refund) never drops them.
    for (const k of ["source", "reference", "reason", "actorId"] as const) if (typeof e[k] === "string" && e[k]) entry[k] = e[k] as string;
    out.push(entry);
  }
  return out;
}

export function orderRefunds(o: OrderLike): OrderRefundView {
  const paidMinor = isSettledStatus(o.status) ? Math.max(0, Math.round(Number(o.amountMinor) || 0)) : 0;
  const seen = new Set<string>();
  const refunds = entriesOf(o.raw).filter((e) => {
    if (e.status !== "processed" || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
  const label = norm(o.status);
  let sum = refunds.reduce((s, e) => s + e.amountMinor, 0);
  const labelOnly = refunds.length === 0 && (label === "refunded" || label === "partially_refunded");
  if (labelOnly && label === "refunded") sum = paidMinor;
  const refundedMinor = Math.min(sum, paidMinor);
  const status = labelOnly && label === "partially_refunded" ? "partially_refunded" : refundedMinor <= 0 ? "paid" : refundedMinor >= paidMinor ? "refunded" : "partially_refunded";
  return { paidMinor, refundedMinor, netMinor: paidMinor - refundedMinor, currency: String(o.currency ?? "INR").toUpperCase(), status, refunds, overRefunded: sum > paidMinor, labelOnly };
}

type SettledLike = { status: string; amountMinor?: number; currency?: string; raw: unknown; paidAt?: Date | string | null };

const at = (o: { paidAt?: Date | string | null }) => (o.paidAt ? new Date(o.paidAt).getTime() || 0 : 0);
const sameSet = (inner: string[], outer: string[]) => inner.every((x) => outer.includes(x));

/**
 * The orders that count as paid coverage for a hire (months paid, plan, what is still due): paid ones, and
 * refunded ones relabelled "paid", so a refund never makes the company owe the amount again. A fully
 * refunded order is dropped when a later paid order of the same kind covers the same hires (refunded and
 * then paid again), so the second payment is not counted on top of the first. Untouched when no row is
 * refunded: the same objects come back.
 */
export function settledOrders<T extends SettledLike>(orders: readonly T[]): T[] {
  const paid = orders.filter((o) => norm(o.status) === "paid");
  const out: T[] = [];
  for (const o of orders) {
    const s = norm(o.status);
    if (s === "paid") {
      out.push(o);
      continue;
    }
    if (s !== "refunded" && s !== "partially_refunded") continue;
    const view = orderRefunds({ status: o.status, amountMinor: o.amountMinor ?? 0, currency: o.currency ?? "INR", raw: o.raw });
    if (view.status === "refunded") {
      const a = orderNotes(o.raw);
      const again = paid.some((p) => {
        const b = orderNotes(p.raw);
        return at(p) >= at(o) && b.mode === a.mode && a.ids.length > 0 && sameSet(a.ids, b.ids) && sameSet(a.dueIds, b.dueIds);
      });
      if (again) continue;
    }
    out.push({ ...o, status: "paid" });
  }
  return out;
}

export type GatewayRefundEntity = { id?: string; amount?: number; status?: string; created_at?: number };
export type RecordPlan =
  | { kind: "recorded"; raw: Record<string, unknown> }
  | { kind: "duplicate" | "over_paid" | "ignored" };

/**
 * What a verified refund.processed event does to an order. A refund id already on the order is a replay
 * (nothing changes); a refund that would take the total above what was paid is refused, not stored.
 */
export function planRefundRecord(order: OrderLike, entity: GatewayRefundEntity): RecordPlan {
  const id = String(entity.id ?? "").trim();
  const amountMinor = Math.round(Number(entity.amount));
  if (!id || norm(entity.status) !== "processed" || !Number.isFinite(amountMinor) || amountMinor <= 0 || !isSettledStatus(order.status)) return { kind: "ignored" };
  if (entriesOf(order.raw).some((e) => e.id === id)) return { kind: "duplicate" };
  const view = orderRefunds(order);
  if (view.refundedMinor + amountMinor > view.paidMinor) return { kind: "over_paid" };
  const created = Number(entity.created_at);
  const entry: RefundEntry = { id, amountMinor, status: "processed", at: Number.isFinite(created) && created > 0 ? new Date(created * 1000).toISOString() : null };
  const raw = rawOf(order.raw);
  return { kind: "recorded", raw: { ...raw, refunds: [...entriesOf(raw), entry] } };
}

export type ManualRefundRequest = {
  amountMinor: number;
  currency: string;
  referenceId: string;
  /** YYYY-MM-DD the money left the bank; not in the future. */
  refundedOn: string;
  reason: string;
  actorId: string;
  /** Idempotency key from the form: the same submit twice records once. */
  key: string;
};
export type ManualPlan =
  | { kind: "recorded"; raw: Record<string, unknown>; entry: RefundEntry; refundedAfterMinor: number; paidMinor: number }
  | { kind: "invalid" | "not_paid" | "wrong_currency" | "duplicate" | "over_refundable"; leftMinor?: number };

/** Id of a manual refund entry: derived from the form's key, so a replay finds itself on the list. */
export const manualRefundId = (key: string) => `manual_${key}`;

/**
 * A refund staff made by bank transfer (owner, 1 Dec 2026): partial allowed, capped at what is left on the order
 * (paid - refunds so far), in the order's currency, with reference, date and reason; no credit note. Stored on the
 * same `raw.refunds` list as gateway refunds, so every total that reads `orderRefunds` counts it.
 */
export function planManualRefund(order: OrderLike, r: ManualRefundRequest, today: string = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)): ManualPlan {
  const day = String(r.refundedOn ?? "");
  const okDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && day <= today;
  if (!Number.isInteger(r.amountMinor) || r.amountMinor <= 0 || !String(r.referenceId ?? "").trim() || !String(r.reason ?? "").trim() || !okDay || !String(r.key ?? "").trim() || !String(r.actorId ?? "").trim()) return { kind: "invalid" };
  if (!isSettledStatus(order.status)) return { kind: "not_paid" };
  if (norm(r.currency) !== norm(order.currency)) return { kind: "wrong_currency" };
  const id = manualRefundId(r.key.trim());
  if (entriesOf(order.raw).some((e) => e.id === id)) return { kind: "duplicate" };
  const view = orderRefunds(order);
  const leftMinor = view.paidMinor - view.refundedMinor;
  if (r.amountMinor > leftMinor) return { kind: "over_refundable", leftMinor };
  const entry: RefundEntry = { id, amountMinor: r.amountMinor, status: "processed", at: day, creditNote: null, source: "manual", reference: r.referenceId.trim(), reason: r.reason.trim(), actorId: r.actorId };
  const raw = rawOf(order.raw);
  return { kind: "recorded", raw: { ...raw, refunds: [...entriesOf(raw), entry] }, entry, refundedAfterMinor: view.refundedMinor + r.amountMinor, paidMinor: view.paidMinor };
}

/** The GST inside a refunded amount: the inclusive 18% split, rounded like a payment's. Export (USD) orders carry none. */
export function refundGstMinor(amountMinor: number, currency: string | null | undefined): number {
  if (!(amountMinor > 0) || norm(currency) === "usd") return 0;
  const s = splitGst(amountMinor, { kind: "india", stateCode: "27", stateName: "Maharashtra" });
  return s.cgstMinor + s.sgstMinor + s.igstMinor;
}

// ───────────── Extra payments: a second payment for a paid order, or one refused for the wrong amount ─────────────

/**
 * Money that reached the gateway outside the order's own amount (payment-flags.ts): a duplicate payment
 * (`raw.duplicatePayments`) or a payment refused for a wrong amount or currency (`raw.amountMismatches`). It was never
 * the order's revenue, so its refund is kept on its own list, `raw.extraRefunds`, and never lowers the order's net paid.
 */
export type ExtraPayment = { paymentId: string; kind: "duplicate" | "mismatch"; amountMinor: number | null; currency: string; at: string | null };
export type ExtraRefundEntry = RefundEntry & { paymentId: string; currency: string };

export function extraPayments(raw: unknown, orderCurrency: string): ExtraPayment[] {
  const r = rawOf(raw);
  const out: ExtraPayment[] = [];
  const seen = new Set<string>();
  const add = (kind: ExtraPayment["kind"], e: Record<string, unknown>, amount: unknown, currency: unknown) => {
    const paymentId = String(e.paymentId ?? "").trim();
    if (!paymentId || seen.has(paymentId)) return;
    seen.add(paymentId);
    const n = Number(amount);
    out.push({ paymentId, kind, amountMinor: amount != null && Number.isInteger(n) && n > 0 ? n : null, currency: String(currency || orderCurrency || "INR").toUpperCase(), at: typeof e.at === "string" ? e.at : null });
  };
  for (const e of Array.isArray(r.duplicatePayments) ? r.duplicatePayments : []) add("duplicate", rawOf(e), rawOf(e).amountMinor, rawOf(e).currency);
  for (const e of Array.isArray(r.amountMismatches) ? r.amountMismatches : []) add("mismatch", rawOf(e), rawOf(e).paidMinor, rawOf(e).paidCurrency);
  return out;
}

export function extraRefundsOf(raw: unknown): ExtraRefundEntry[] {
  const list = rawOf(raw).extraRefunds;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: ExtraRefundEntry[] = [];
  for (const x of list) {
    const e = rawOf(x);
    const id = String(e.id ?? "").trim();
    const paymentId = String(e.paymentId ?? "").trim();
    const amountMinor = Number(e.amountMinor);
    if (!id || !paymentId || seen.has(id) || norm(e.status) !== "processed" || !Number.isInteger(amountMinor) || amountMinor <= 0) continue;
    seen.add(id);
    const entry: ExtraRefundEntry = { id, paymentId, amountMinor, status: "processed", currency: String(e.currency ?? "").toUpperCase(), at: typeof e.at === "string" ? e.at : null };
    for (const k of ["source", "reference", "reason", "actorId"] as const) if (typeof e[k] === "string" && e[k]) entry[k] = e[k] as string;
    out.push(entry);
  }
  return out;
}

/** What is still to go back on one extra payment; null when its amount is unknown (the gateway sent none). */
export function extraLeftMinor(raw: unknown, p: ExtraPayment): number | null {
  if (p.amountMinor == null) return null;
  const back = extraRefundsOf(raw).filter((e) => e.paymentId === p.paymentId).reduce((s, e) => s + e.amountMinor, 0);
  return Math.max(0, p.amountMinor - back);
}

export type ExtraPlan =
  | { kind: "recorded"; raw: Record<string, unknown>; entry: ExtraRefundEntry; payment: ExtraPayment; leftAfterMinor: number | null }
  | { kind: "invalid" | "not_extra" | "wrong_currency" | "duplicate" | "over_refundable" | "ignored"; leftMinor?: number };

function planExtra(order: { currency: string; raw: unknown }, paymentId: string, entry: Omit<ExtraRefundEntry, "paymentId" | "currency">, currency: string | null): ExtraPlan {
  const p = extraPayments(order.raw, order.currency).find((x) => x.paymentId === paymentId);
  if (!p) return { kind: "not_extra" };
  if (currency != null && norm(currency) !== norm(p.currency)) return { kind: "wrong_currency" };
  if (extraRefundsOf(order.raw).some((e) => e.id === entry.id)) return { kind: "duplicate" };
  const left = extraLeftMinor(order.raw, p);
  if (left != null && entry.amountMinor > left) return { kind: "over_refundable", leftMinor: left };
  const full: ExtraRefundEntry = { ...entry, paymentId, currency: p.currency };
  const raw = rawOf(order.raw);
  return { kind: "recorded", raw: { ...raw, extraRefunds: [...extraRefundsOf(raw), full] }, entry: full, payment: p, leftAfterMinor: left == null ? null : left - entry.amountMinor };
}

/** A verified refund.processed event for an extra payment (the gateway refunds it by that payment's own id). */
export function planExtraRefundRecord(order: { currency: string; raw: unknown }, entity: GatewayRefundEntity & { payment_id?: string }): ExtraPlan {
  const id = String(entity.id ?? "").trim();
  const amountMinor = Math.round(Number(entity.amount));
  if (!id || norm(entity.status) !== "processed" || !Number.isFinite(amountMinor) || amountMinor <= 0 || !entity.payment_id) return { kind: "ignored" };
  const created = Number(entity.created_at);
  return planExtra(order, String(entity.payment_id), { id, amountMinor, status: "processed", at: Number.isFinite(created) && created > 0 ? new Date(created * 1000).toISOString() : null }, null);
}

/** Staff returned an extra payment by bank transfer: same checks as `planManualRefund`, capped at that payment, in its currency. */
export function planManualExtraRefund(order: { currency: string; raw: unknown }, r: ManualRefundRequest & { paymentId: string }, today: string = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)): ExtraPlan {
  const day = String(r.refundedOn ?? "");
  const okDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && day <= today;
  if (!Number.isInteger(r.amountMinor) || r.amountMinor <= 0 || !String(r.referenceId ?? "").trim() || !String(r.reason ?? "").trim() || !okDay || !String(r.key ?? "").trim() || !String(r.actorId ?? "").trim() || !String(r.paymentId ?? "").trim()) return { kind: "invalid" };
  return planExtra(
    order,
    r.paymentId.trim(),
    { id: manualRefundId(r.key.trim()), amountMinor: r.amountMinor, status: "processed", at: day, source: "manual", reference: r.referenceId.trim(), reason: r.reason.trim(), actorId: r.actorId },
    r.currency,
  );
}
