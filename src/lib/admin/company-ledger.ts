import { billingPlanOf, orderRecordedFee, postpaidAnchor, postpaidDueOn } from "../billing-plan.ts";
import { acceptedLineCharge } from "../accepted-charge.ts";
import { parseOffer } from "../offer.ts";
import type { PerHireFeeSetting } from "../per-hire-fee.ts";
import { isSettledStatus, orderRefunds, settledOrders } from "../refund-accounting.ts";
import { isActiveHire } from "../hire-status.ts";
import { orderProposalIds } from "../order-ids.ts";
import { addMoney, NO_MONEY, type Money } from "./billing/currency.ts";
import { toInrMinor } from "./money.ts";
import { addMonthsIso } from "./stipend-dues.ts";

/**
 * One company's money, per hire and per payment (ADP-20; legacy
 * admin-company-detail.tsx payments + "Upcoming payments" tabs).
 *
 * Per hire (accepted, processing or hired proposal):
 *  - not paid yet: the whole upfront charge is due, by the start date;
 *  - paid in full (an upfront / "total" order): nothing due, and the total is
 *    what was actually paid (a promo makes it less than the list price;
 *    legacy did the same);
 *  - monthly plan: months paid from the monthly orders, the remaining
 *    instalments (no hiring fee after the first) are due, next one on
 *    start + months paid;
 *  - hired with no order on record (free activation, legacy data): settled.
 *
 * Money is in the offer's currency per row; company totals are INR (USD at
 * the business rate), like every other admin total.
 */

type ProposalLike = {
  id: string;
  internId: string;
  projectId: string | null;
  status: string;
  offerDetails: unknown;
  currency: string | null;
  hiredAt?: Date | string | null;
};
type PaymentLike = {
  id: string;
  status: string;
  amountMinor: number;
  currency: string;
  paidAt: Date | string | null;
  createdAt: Date | string | null;
  raw: unknown;
};

export type HireLedger = {
  proposalId: string;
  internId: string;
  projectId: string | null;
  status: string;
  currency: "INR" | "USD";
  fullTime: boolean;
  /** Annual CTC for full-time offers (minor units), else null. */
  ctcMinor: number | null;
  monthlyMinor: number | null;
  plan: "upfront" | "monthly" | "postpaid" | "unpaid";
  totalMinor: number;
  paidMinor: number;
  /** Refunded to the company out of `paidMinor` (a contra record: paid stays as recorded; 0 when none). */
  refundedMinor: number;
  dueMinor: number;
  months: number;
  monthsPaid: number;
  monthsLeft: number;
  nextDueDate: string | null;
};

export type PaymentLedger = {
  paymentId: string;
  proposalIds: string[];
  /** "Full-time", "Internship" or "Mixed"; null when the order names no proposal. */
  type: "Full-time" | "Internship" | "Mixed" | null;
  mode: "Monthly" | "Upfront" | "Hiring charge";
  /** Refunded out of this order, in its own currency (0 when none). */
  refundedMinor: number;
};

export type CompanyLedger = {
  hires: HireLedger[];
  payments: Map<string, PaymentLedger>;
  /** `paid` is as recorded, `refunded` the contra, `netPaid` = paid - refunded; billed = net paid + remaining. */
  totals: { billedInrMinor: number; paidInrMinor: number; refundedInrMinor: number; netPaidInrMinor: number; remainingInrMinor: number };
  /** The same figures with rupees and dollars apart: what screens show. `totals` converts at the fixed rate and is for internal ordering only. */
  totalsByCurrency: { billed: Money; paid: Money; refunded: Money; netPaid: Money; remaining: Money };
};

function notesOf(raw: unknown): { ids: string[]; dueIds: string[]; firstMonthIds: string[]; mode: string } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const order = (r.order && typeof r.order === "object" ? r.order : {}) as Record<string, unknown>;
  const n = (r.notes ?? order.notes ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : []);
  return { ids: orderProposalIds(r), dueIds: list(n.dueProposalIds), firstMonthIds: list(n.firstMonthProposalIds), mode: String(n.paymentMode ?? "total").toLowerCase() };
}

const time = (d: Date | string | null | undefined) => {
  if (!d) return 0;
  const t = new Date(d).getTime();
  return Number.isFinite(t) ? t : 0;
};

export function companyLedger(
  proposals: ProposalLike[],
  payments: PaymentLike[],
  /** The intern's live score: names the band of an offer that stored none, for the hiring-fee setting. Nothing else is priced on it (accepted-charge.ts). */
  _scoreOf?: (internId: string) => number,
  /** The live hiring-fee setting, for hires not yet paid; paid ones keep the fee their order recorded. */
  feeSetting?: PerHireFeeSetting,
): CompanyLedger {
  const byId = new Map(proposals.map((p) => [p.id, p]));
  const offers = new Map(proposals.map((p) => [p.id, parseOffer(p.offerDetails, p.currency)]));

  const paidMinor = new Map<string, number>();
  const monthlyCount = new Map<string, number>();
  const paidInFull = new Set<string>();
  const feePaid = new Set<string>(); // post-paid hires: the hiring-charge order is in
  const paymentInfo = new Map<string, PaymentLedger>();

  // Oldest first, so "first monthly payment" (which carries the fee) is right. A refunded order still
  // counts as paid coverage (a refund is a contra record, never a reopened receivable).
  const refundOf = new Map(payments.map((p) => [p.id, orderRefunds(p)]));
  const refundedMinor = new Map<string, number>();
  const paid = settledOrders(payments).sort((a, b) => time(a.paidAt ?? a.createdAt) - time(b.paidAt ?? b.createdAt));

  for (const pay of payments) {
    const { ids, mode } = notesOf(pay.raw);
    const kinds = new Set(ids.map((id) => (offers.get(id)?.fullTime ? "Full-time" : byId.has(id) ? "Internship" : null)).filter(Boolean));
    paymentInfo.set(pay.id, {
      paymentId: pay.id,
      proposalIds: ids,
      type: kinds.size === 0 ? null : kinds.size > 1 ? "Mixed" : (kinds.values().next().value as "Full-time" | "Internship"),
      mode: mode === "monthly" ? "Monthly" : mode === "hiring_fee" ? "Hiring charge" : "Upfront",
      refundedMinor: refundOf.get(pay.id)?.refundedMinor ?? 0,
    });
  }

  for (const pay of paid) {
    const { ids, dueIds, firstMonthIds, mode } = notesOf(pay.raw);
    const mine = ids.filter((id) => byId.has(id));
    if (mine.length === 0) continue;
    const monthly = mode === "monthly";
    const feeOnly = mode === "hiring_fee";
    // What each line should have cost in this order, to split the amount.
    const weights = mine.map((id) => {
      const offer = offers.get(id)!;
      const isMonthly = monthly || dueIds.includes(id);
      const first = (monthlyCount.get(id) ?? 0) === 0 && !feePaid.has(id);
      return Math.max(1, acceptedLineCharge(offer, feeOnly ? "postpaid" : isMonthly ? "monthly" : "upfront", { firstPayment: first, feeMinor: orderRecordedFee(pay.raw, id) }).totalMinor);
    });
    const sum = weights.reduce((s, w) => s + w, 0);
    let left = Math.max(0, pay.amountMinor);
    const orderRefunded = refundOf.get(pay.id)?.refundedMinor ?? 0;
    let refundLeft = orderRefunded;
    mine.forEach((id, i) => {
      const share = i === mine.length - 1 ? left : Math.round((Math.max(0, pay.amountMinor) * weights[i]) / sum);
      left -= share;
      paidMinor.set(id, (paidMinor.get(id) ?? 0) + share);
      if (orderRefunded > 0) {
        const part = i === mine.length - 1 ? refundLeft : Math.min(refundLeft, Math.round((orderRefunded * share) / Math.max(1, pay.amountMinor)));
        refundLeft -= part;
        refundedMinor.set(id, (refundedMinor.get(id) ?? 0) + part);
      }
      if (feeOnly) {
        feePaid.add(id);
        // The fee order also paid Month 1 when its notes say so (orders from before that rule did not).
        if (firstMonthIds.includes(id)) monthlyCount.set(id, (monthlyCount.get(id) ?? 0) + 1);
      } else if (monthly || dueIds.includes(id)) monthlyCount.set(id, (monthlyCount.get(id) ?? 0) + 1);
      else paidInFull.add(id);
    });
  }

  const hires: HireLedger[] = [];
  for (const p of proposals) {
    if (!["accepted", "processing"].includes(p.status) && !isActiveHire(p)) continue;
    const offer = offers.get(p.id)!;
    const base = {
      proposalId: p.id,
      internId: p.internId,
      projectId: p.projectId,
      status: p.status,
      currency: offer.currency,
      fullTime: Boolean(offer.fullTime),
      ctcMinor: offer.fullTime?.annualCtcMinor ?? null,
      monthlyMinor: offer.fullTime ? null : offer.monthlyMinor,
      months: offer.fullTime ? 1 : offer.months,
      refundedMinor: refundedMinor.get(p.id) ?? 0,
    };
    const paidSoFar = paidMinor.get(p.id) ?? 0;
    const monthsPaid = monthlyCount.get(p.id) ?? 0;

    if (feePaid.has(p.id) && !offer.fullTime && billingPlanOf(p.id, paid) === "postpaid") {
      const left = Math.max(0, base.months - monthsPaid);
      const instalment = acceptedLineCharge(offer, "postpaid", { firstPayment: false }).totalMinor;
      const due = instalment * left;
      hires.push({
        ...base,
        plan: "postpaid",
        totalMinor: paidSoFar + due,
        paidMinor: paidSoFar,
        dueMinor: due,
        monthsPaid: Math.min(monthsPaid, base.months),
        monthsLeft: left,
        nextDueDate: left > 0 ? postpaidDueOn(postpaidAnchor(offer.startDate, p.hiredAt), base.months, monthsPaid + 1) : null,
      });
    } else if (paidInFull.has(p.id) || (isActiveHire(p) && monthsPaid === 0)) {
      hires.push({ ...base, plan: "upfront", totalMinor: paidSoFar, paidMinor: paidSoFar, dueMinor: 0, monthsPaid: base.months, monthsLeft: 0, nextDueDate: null });
    } else if (monthsPaid > 0) {
      const left = Math.max(0, base.months - monthsPaid);
      const instalment = acceptedLineCharge(offer, "monthly", { firstPayment: false }).totalMinor;
      const due = instalment * left;
      hires.push({
        ...base,
        plan: "monthly",
        totalMinor: paidSoFar + due,
        paidMinor: paidSoFar,
        dueMinor: due,
        monthsPaid: Math.min(monthsPaid, base.months),
        monthsLeft: left,
        nextDueDate: left > 0 ? addMonthsIso(offer.startDate, monthsPaid) : null,
      });
    } else {
      const due = acceptedLineCharge(offer, "upfront", { feeSetting, bandScore: _scoreOf?.(p.internId) }).totalMinor;
      hires.push({ ...base, plan: "unpaid", totalMinor: due, paidMinor: 0, dueMinor: due, monthsPaid: 0, monthsLeft: base.months, nextDueDate: offer.startDate });
    }
  }

  // Money received, as recorded: every settled row, including a refunded order replaced by a new payment.
  const received = payments.filter((p) => isSettledStatus(p.status));
  const paidInr = received.reduce((s, p) => s + toInrMinor(p.amountMinor, p.currency), 0);
  const refundedInr = received.reduce((s, p) => s + toInrMinor(refundOf.get(p.id)?.refundedMinor ?? 0, p.currency), 0);
  const remainingInr = hires.reduce((s, h) => s + toInrMinor(h.dueMinor, h.currency), 0);
  return {
    hires,
    payments: paymentInfo,
    totals: { billedInrMinor: paidInr - refundedInr + remainingInr, paidInrMinor: paidInr, refundedInrMinor: refundedInr, netPaidInrMinor: paidInr - refundedInr, remainingInrMinor: remainingInr },
    totalsByCurrency: (() => {
      const paid = received.reduce((m, p) => addMoney(m, p.amountMinor, p.currency), NO_MONEY);
      const refunded = received.reduce((m, p) => addMoney(m, refundOf.get(p.id)?.refundedMinor ?? 0, p.currency), NO_MONEY);
      const remaining = hires.reduce((m, h) => addMoney(m, h.dueMinor, h.currency), NO_MONEY);
      const netPaid = { inr: paid.inr - refunded.inr, usd: paid.usd - refunded.usd };
      return { paid, refunded, netPaid, remaining, billed: { inr: netPaid.inr + remaining.inr, usd: netPaid.usd + remaining.usd } };
    })(),
  };
}
