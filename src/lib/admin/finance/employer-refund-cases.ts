import { NO_MONEY, addMoney, type Money } from "../billing/currency.ts";
import { orderNotes } from "../../billing-plan.ts";
import { orderReview } from "../../payment-flags.ts";
import { extraLeftMinor, extraPayments, extraRefundsOf, manualRefundId, orderRefunds, type RefundEntry } from "../../refund-accounting.ts";

/**
 * Billing › Employers › Refunds: every case where money could go back to a company, with its status worked out from
 * the system, as the Intern Refunds tab does for candidates. Pure: the loader hands in orders, the offers they paid
 * for and the timesheet credits; nothing here reads the DB.
 *
 * The cases, each from a rule that already exists in the code (never a new policy):
 * - duplicate   A second payment came in for an order already paid (payment-flags.ts): it goes back in full.
 * - mismatch    A payment was refused for its amount or currency and never settled the order: it goes back in full.
 * - not_hired   An order paid for offers that could not all be hired at settlement (payments.ts needsReview): the
 *               share of the offers not hired goes back (pro rata to each offer's list charge).
 * - month       A month was paid out of turn (payments.ts month_mismatch): a person has to check it.
 * - surplus     A paid month approved with fewer hours than paid for (employer_credits): refund or roll over.
 * - order       Every other paid order: hired, so final under the employer terms ("All payments are non-refundable
 *               unless otherwise stated"); staff can still refund one by choice, and then it shows as Refunded.
 * ₹ and $ stay apart everywhere (owner): a case carries its own currency, and totals are Money.
 */

export const REFUND_STATUSES = ["to_refund", "check", "refunded", "credited", "not_refundable"] as const;
export type EmpRefundStatus = (typeof REFUND_STATUSES)[number];
export const EMP_REFUND_STATUS_LABEL: Record<EmpRefundStatus, string> = {
  to_refund: "To refund",
  check: "Check",
  refunded: "Refunded",
  credited: "Rolled over",
  not_refundable: "Not refundable",
};
export type EmpRefundKind = "duplicate" | "mismatch" | "not_hired" | "month" | "surplus" | "order";
export const EMP_REFUND_KIND_LABEL: Record<EmpRefundKind, string> = {
  duplicate: "Paid twice",
  mismatch: "Wrong amount",
  not_hired: "Not hired",
  month: "Month out of turn",
  surplus: "Unused hours",
  order: "Order",
};

/** Razorpay takes refunds on a payment for 180 days after it was made; after that the money goes back by bank. Unverified against Razorpay's current terms. */
export const GATEWAY_REFUND_DAYS = 180;

export type CaseOrder = {
  id: string;
  orderId: string;
  employerId: string;
  company: string;
  email: string | null;
  phone: string | null;
  status: string;
  amountMinor: number;
  currency: string;
  gateway: string | null;
  paidAt: string | null;
  createdAt: string | null;
  raw: unknown;
  /** A Findtern Pro order (lib/admin/payment-kind). */
  pro: boolean;
  /** Who the order paid for, admin view. */
  candidates: string;
};
export type CaseProposal = { id: string; status: string; hiredAt: string | null; candidate: string; /** The offer's list charge under the order's pay mode, the weight of its share. */ weightMinor: number };
export type CaseCredit = {
  id: string;
  employerId: string;
  company: string;
  email: string | null;
  phone: string | null;
  candidate: string;
  month: string;
  status: string;
  amountMinor: number;
  currency: string;
  hoursPaid: number;
  hoursWorked: number;
  reason: string | null;
  referenceId: string | null;
  createdAt: string | null;
  resolvedAt: string | null;
  /** The hire and engagement month the credit is for (one credit per month). */
  proposalId?: string;
  monthIndex?: number;
};
export type RefundCasesInput = { orders: readonly CaseOrder[]; proposals: ReadonlyMap<string, CaseProposal>; credits: readonly CaseCredit[] };

export type CaseRefund = { id: string; amountMinor: number; at: string | null; reference: string | null; source: "manual" | "razorpay"; creditNote: string | null; reason: string | null };
export type RefundCase = {
  key: string;
  kind: EmpRefundKind;
  status: EmpRefundStatus;
  /** One short line: why this status. */
  why: string;
  employerId: string;
  company: string;
  email: string | null;
  phone: string | null;
  candidate: string;
  currency: "INR" | "USD";
  /** The money the case is about: the order, the extra payment, or the surplus. Null when the gateway sent no amount. */
  paidMinor: number | null;
  /** What should go back. 0 when nothing is owed; null when it cannot be worked out (a person checks). */
  owedMinor: number | null;
  refundedMinor: number;
  /** Most that can still be recorded on this case (the server checks it again). Null: no cap known. */
  leftMinor: number | null;
  refunds: CaseRefund[];
  at: string | null;
  /** Last day a Razorpay refund is possible (YYYY-MM-DD, IST), on cases paid through Razorpay; null otherwise. */
  gatewayUntil: string | null;
  orderId: string | null;
  orderRowId: string | null;
  extraPaymentId: string | null;
  creditId: string | null;
  /** How Record refund records it; null when nothing can be recorded. */
  action: "order" | "extra" | "surplus" | null;
  /** A timesheet credit's hire and month, so the one list can tell when the hours row already covers it. */
  hireMonth?: { proposalId: string; month: number } | null;
};

const cur = (c: string | null | undefined): "INR" | "USD" => (String(c ?? "").toUpperCase() === "USD" ? "USD" : "INR");
const ms = (v: string | null | undefined) => (v ? Date.parse(v) || 0 : 0);
const istDay = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A surplus refund is recorded on the order that paid the month under this id (employer-credit-resolve.ts key `credit_<id>`). */
const creditRefundId = (creditId: string) => manualRefundId(`credit_${creditId}`);
const SETTLED = new Set(["paid", "refunded", "partially_refunded"]);

function caseRefund(e: RefundEntry): CaseRefund {
  return { id: e.id, amountMinor: e.amountMinor, at: e.at ?? null, reference: e.reference ?? (e.source === "manual" ? null : e.id), source: e.source === "manual" ? "manual" : "razorpay", creditNote: e.creditNote ?? null, reason: e.reason ?? null };
}

function gatewayUntil(o: CaseOrder, at: string | null): string | null {
  if (String(o.gateway ?? "").toLowerCase() !== "razorpay") return null;
  const t = ms(at ?? o.paidAt ?? o.createdAt);
  return t ? istDay(t + GATEWAY_REFUND_DAYS * 86_400_000) : null;
}

/**
 * The offers a not-all-hired order paid for but did not hire: not hired now, or hired by an earlier order (hired before
 * this one was paid). Weighted by list charge; when the count disagrees with what settlement recorded, settlement's
 * counts win and the shares are equal.
 */
export function notHiredShare(o: CaseOrder, proposals: ReadonlyMap<string, CaseProposal>): { owedMinor: number; missed: number; expected: number; /** The order also paid a running month: its price is not only the offers' list charges, so no share is worked out. */ mixed?: boolean } {
  const { ids, dueIds } = orderNotes(o.raw);
  const hireIds = ids.filter((id) => !dueIds.includes(id));
  const nr = ((o.raw ?? {}) as { needsReview?: { expected?: unknown; hired?: unknown } }).needsReview ?? {};
  const expected = Number.isInteger(nr.expected) ? Number(nr.expected) : hireIds.length;
  const hiredCount = Number.isInteger(nr.hired) ? Number(nr.hired) : null;
  const paidAt = ms(o.paidAt);
  const missedIds = hireIds.filter((id) => {
    const p = proposals.get(id);
    if (!p) return true;
    const hired = ["hired", "completed"].includes(p.status.toLowerCase()) || Boolean(p.hiredAt);
    return !hired || (paidAt > 0 && ms(p.hiredAt) > 0 && ms(p.hiredAt) < paidAt - 60_000);
  });
  const paid = Math.max(0, Math.round(o.amountMinor));
  const wanted = hiredCount != null ? Math.max(0, expected - hiredCount) : missedIds.length;
  if (wanted === 0 || expected === 0) return { owedMinor: 0, missed: 0, expected };
  // The amount paid also covers months for running placements (dueIds); splitting it over the new hires alone would refund too much.
  if (dueIds.length > 0) return { owedMinor: 0, missed: wanted, expected, mixed: true };
  const weights = hireIds.map((id) => Math.max(0, proposals.get(id)?.weightMinor ?? 0));
  const total = weights.reduce((s, w) => s + w, 0);
  // Weights only when every offer prices: an offer with no list charge would make its share look free.
  if (missedIds.length === wanted && total > 0 && hireIds.length > 0 && weights.every((w) => w > 0)) {
    const missedWeight = hireIds.reduce((s, id, i) => s + (missedIds.includes(id) ? weights[i] : 0), 0);
    return { owedMinor: Math.min(paid, Math.round((paid * missedWeight) / total)), missed: wanted, expected };
  }
  return { owedMinor: Math.min(paid, Math.round((paid * wanted) / Math.max(expected, wanted))), missed: wanted, expected };
}

/** Every refund case, most urgent first (to refund, then check, then the rest; newest first inside each). */
export function refundCases(input: RefundCasesInput): RefundCase[] {
  const out: RefundCase[] = [];
  const creditRefunds = new Map<string, CaseRefund>();
  // Only a refund that a surplus row below owns is kept off the order's own refunds; one that merely looks like it (same key shape) stays on the order, so no refund is lost.
  const creditIds = new Set(input.credits.map((c) => creditRefundId(c.id)));

  for (const o of input.orders) {
    const base = { employerId: o.employerId, company: o.company, email: o.email, phone: o.phone, orderId: o.orderId, orderRowId: o.id };
    // Extra payments first: they exist even on an order that never settled (a refused amount).
    for (const p of extraPayments(o.raw, o.currency)) {
      const back = extraRefundsOf(o.raw).filter((e) => e.paymentId === p.paymentId);
      const refunded = back.reduce((s, e) => s + e.amountMinor, 0);
      const left = extraLeftMinor(o.raw, p);
      // Amount unknown (the gateway sent none): once something was returned the row cannot be closed by amount, so a person checks it.
      const status: EmpRefundStatus = left === 0 ? "refunded" : left == null && refunded > 0 ? "check" : "to_refund";
      const wrongCurrency = cur(p.currency) !== cur(o.currency);
      out.push({
        ...base,
        key: `extra:${o.id}:${p.paymentId}`,
        kind: p.kind,
        status,
        why: left == null && refunded > 0 ? "Amount not sent, part returned: check Razorpay" : p.kind === "duplicate" ? "Second payment for a paid order" : p.amountMinor == null ? "Payment refused, amount not sent: check Razorpay" : wrongCurrency ? "Paid in the wrong currency, not settled" : "Paid the wrong amount, not settled",
        candidate: o.candidates,
        currency: cur(p.currency),
        paidMinor: p.amountMinor,
        owedMinor: p.amountMinor,
        refundedMinor: refunded,
        leftMinor: left,
        refunds: back.map(caseRefund),
        at: p.at ?? o.paidAt ?? o.createdAt,
        gatewayUntil: gatewayUntil(o, p.at),
        extraPaymentId: p.paymentId,
        creditId: null,
        action: left === 0 ? null : "extra",
      });
    }

    if (!SETTLED.has(String(o.status).toLowerCase()) || !(o.amountMinor > 0)) continue;
    const view = orderRefunds(o);
    const own: CaseRefund[] = [];
    for (const e of view.refunds) {
      const r = caseRefund(e);
      if (creditIds.has(e.id)) creditRefunds.set(e.id, r);
      else own.push(r);
    }
    // A row labelled refunded with no amounts recorded: the whole order went back, date unknown.
    const partialLabel = view.labelOnly && view.status === "partially_refunded";
    if (view.labelOnly && !partialLabel) own.push({ id: `label:${o.id}`, amountMinor: view.refundedMinor, at: null, reference: null, source: "razorpay", creditNote: null, reason: null });
    const refunded = own.reduce((s, r) => s + r.amountMinor, 0);
    const paid = view.paidMinor;
    const leftOnOrder = Math.max(0, paid - view.refundedMinor);
    const review = orderReview(o.raw as Record<string, unknown> | null).reasons.map((r) => r.code);
    const common = { ...base, candidate: o.candidates, currency: cur(o.currency), paidMinor: paid, refunds: own, refundedMinor: refunded, at: o.paidAt ?? o.createdAt, gatewayUntil: gatewayUntil(o, o.paidAt), extraPaymentId: null, creditId: null };

    if (review.includes("not_all_hired")) {
      const share = notHiredShare(o, input.proposals);
      const left = Math.max(0, share.owedMinor - refunded);
      // The share caps the form (nothing more to record once it is refunded, so no button); with no share worked out the order's own balance is the cap.
      const leftMinor = share.owedMinor > 0 ? Math.min(left, leftOnOrder) : leftOnOrder;
      out.push({
        ...common,
        key: `order:${o.id}`,
        kind: "not_hired",
        status: share.owedMinor > 0 && left > 0 ? "to_refund" : refunded > 0 ? "refunded" : "check",
        why: share.mixed ? "Also paid a running month: work out the share by hand" : share.owedMinor > 0 ? `Paid for ${plural(share.expected, "offer")}, ${share.missed} not hired` : "Flagged not hired, no share found",
        owedMinor: share.owedMinor > 0 ? share.owedMinor : null,
        leftMinor,
        action: leftMinor > 0 ? "order" : null,
      });
      continue;
    }
    if (review.includes("month_mismatch")) {
      out.push({ ...common, key: `order:${o.id}`, kind: "month", status: refunded > 0 ? "refunded" : "check", why: "A month was paid out of turn", owedMinor: null, leftMinor: leftOnOrder, action: leftOnOrder > 0 ? "order" : null });
      continue;
    }
    const hired = !o.pro && o.candidates.trim() !== "";
    out.push({
      ...common,
      key: `order:${o.id}`,
      kind: "order",
      status: refunded > 0 ? "refunded" : partialLabel ? "check" : "not_refundable",
      why: refunded > 0 ? own.findLast((r) => r.reason)?.reason || "Refunded by choice" : partialLabel ? "Marked partly refunded, no amount recorded" : o.pro ? "Findtern Pro: non-refundable" : hired ? "Hired: payments are final" : "Paid, final under the terms",
      owedMinor: 0,
      leftMinor: leftOnOrder,
      action: leftOnOrder > 0 ? "order" : null,
    });
  }

  for (const c of input.credits) {
    const s = c.status.toLowerCase();
    const refund = creditRefunds.get(creditRefundId(c.id));
    const refunded = s === "refunded" ? (refund?.amountMinor ?? c.amountMinor) : 0;
    const status: EmpRefundStatus = s === "pending" ? "to_refund" : s === "refunded" ? "refunded" : s === "rolled_over" ? "credited" : "not_refundable";
    const hours = Math.max(0, Math.round((c.hoursPaid - c.hoursWorked) * 100) / 100);
    out.push({
      key: `credit:${c.id}`,
      kind: "surplus",
      status,
      why: s === "dismissed" ? c.reason || "Dismissed" : s === "rolled_over" ? "Taken off the next payment" : `${hours}h unused in ${c.month}`,
      employerId: c.employerId,
      company: c.company,
      email: c.email,
      phone: c.phone,
      candidate: c.candidate,
      currency: cur(c.currency),
      paidMinor: c.amountMinor,
      owedMinor: s === "dismissed" || s === "rolled_over" ? 0 : c.amountMinor,
      refundedMinor: refunded,
      leftMinor: s === "pending" ? c.amountMinor : 0,
      refunds: s === "refunded" ? [refund ?? { id: creditRefundId(c.id), amountMinor: c.amountMinor, at: c.resolvedAt, reference: c.referenceId, source: "manual", creditNote: null, reason: null }] : [],
      at: c.createdAt,
      gatewayUntil: null,
      orderId: null,
      orderRowId: null,
      extraPaymentId: null,
      creditId: c.id,
      action: s === "pending" ? "surplus" : null,
      hireMonth: c.proposalId && c.monthIndex != null ? { proposalId: c.proposalId, month: c.monthIndex } : null,
    });
  }

  const rank: Record<EmpRefundStatus, number> = { to_refund: 0, check: 1, refunded: 2, credited: 3, not_refundable: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || ms(b.at) - ms(a.at) || a.key.localeCompare(b.key));
}

export type RefundCasesSummary = {
  counts: Record<EmpRefundStatus, number> & { all: number };
  /** Still to go back on To refund cases, ₹ and $ apart. */
  toRefund: Money;
  /** To refund cases whose amount is unknown (the gateway sent none). */
  unknown: number;
  refunded: Money;
  /** The earliest Razorpay last day among To refund cases still inside it, for the header. */
  nextGatewayDay: string | null;
};

export function refundCasesSummary(rows: readonly RefundCase[], today: string): RefundCasesSummary {
  const counts = { all: rows.length, to_refund: 0, check: 0, refunded: 0, credited: 0, not_refundable: 0 };
  let toRefund = NO_MONEY;
  let refunded = NO_MONEY;
  let unknown = 0;
  let next: string | null = null;
  for (const r of rows) {
    counts[r.status] += 1;
    if (r.refundedMinor > 0) refunded = addMoney(refunded, r.refundedMinor, r.currency);
    if (r.status !== "to_refund") continue;
    if (r.owedMinor == null) unknown += 1;
    else toRefund = addMoney(toRefund, Math.max(0, r.owedMinor - r.refundedMinor), r.currency);
    if (r.gatewayUntil && r.gatewayUntil >= today && (!next || r.gatewayUntil < next)) next = r.gatewayUntil;
  }
  return { counts, toRefund, unknown, refunded, nextGatewayDay: next };
}

export const isRefundStatus = (s: string): s is EmpRefundStatus => (REFUND_STATUSES as readonly string[]).includes(s);

/**
 * Refunds is one list (owner, 5 Dec 2026: "we dont want other refund cases, make sure they all are at above list or
 * remove em"): the cases join the hours rows above. A plain paid order with nothing owed and nothing refunded is left
 * out (nothing to do on it); every other case stays, so no money owed or given back drops off the screen.
 */
export const caseInRefundList = (c: Pick<RefundCase, "kind" | "status" | "refundedMinor">): boolean => !(c.kind === "order" && c.status === "not_refundable" && c.refundedMinor === 0);

/**
 * An open timesheet credit for a month the hours list already shows (that hire's current month, or any month of a contract
 * paid upfront, which the hours row covers whole) once that row has worked the month out: the hours row is the one to act
 * on, so the credit is not listed again and the month is not counted twice. The server already refuses to give one month back twice. Closed credits stay as history.
 */
export function coveredByHours(c: Pick<RefundCase, "status" | "hireMonth">, hours: readonly { proposalId: string; plan: string; month: number | null; state: string }[]): boolean {
  const hm = c.hireMonth;
  if (!hm || (c.status !== "to_refund" && c.status !== "check")) return false;
  // Only when the hours row has worked the month out; while it waits (timesheet, payment, start) the credit stays listed.
  return hours.some((h) => h.proposalId === hm.proposalId && (h.plan === "upfront" || h.month === hm.month) && DECIDED.has(h.state));
}
const DECIDED = new Set(["refund", "if_ended", "refunded", "none"]);

/** Which status pill of the one list a case sits under: Check with To refund (both need an action), Rolled over with Refunded. */
export const CASE_LIST_STATE = { to_refund: "refund", check: "refund", refunded: "refunded", credited: "refunded", not_refundable: "none" } as const satisfies Record<EmpRefundStatus, string>;
