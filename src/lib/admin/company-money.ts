import { acceptedLineCharge } from "../accepted-charge.ts";
import { monthlyDues } from "../dues.ts";
import { parseOffer } from "../offer.ts";
import { isSettledStatus, orderRefunds, settledOrders } from "../refund-accounting.ts";
import type { PerHireFeeSetting } from "../per-hire-fee.ts";
import { addMoney, NO_MONEY, type Money } from "./billing/currency.ts";
import { toInrMinor } from "./money.ts";
import { addMonthsIso } from "./stipend-dues.ts";

/**
 * Per-company money columns for the admin companies list (legacy showed last
 * payment, upcoming payment and amount left, routes.ts:9898-10324).
 *
 * Built from what is actually owed, not legacy's "billed minus paid", whose
 * "billed" counted checkouts that were opened and abandoned:
 *  - accepted/processing proposals not yet paid → their upfront charge, due by
 *    the start date;
 *  - monthly-plan hires with months left → the remaining instalments, next one
 *    due start + months paid.
 * Everything is in INR minor units (USD converted at the business rate).
 */

type ProposalLike = { id: string; employerId: string | null; internId: string; status: string; offerDetails: unknown; currency: string | null; hiredAt?: Date | string | null };
type PaymentLike = { employerId: string; status: string; amountMinor: number; currency: string; paidAt: Date | string | null; createdAt: Date | string | null; raw: unknown };

export type CompanyMoney = {
  lastPaymentAt: string | null;
  lastPaymentInrMinor: number | null;
  nextDueDate: string | null;
  amountLeftInrMinor: number;
  /** Refunded to the company across its orders (a contra record; the payments above stay as recorded). */
  refundedInrMinor: number;
  /** The same facts in their own currencies (what screens show); the INR fields above convert at the fixed rate, for ordering only. */
  lastPayment: { minor: number; currency: string } | null;
  amountLeft: Money;
  refunded: Money;
};

const iso = (d: Date | string | null | undefined) => {
  if (!d) return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

export function companyMoney(
  employerIds: string[],
  proposals: ProposalLike[],
  payments: PaymentLike[],
  /** The intern's live score: names the band of an offer that stored none, for the hiring-fee setting. Nothing else is priced on it (accepted-charge.ts). */
  _scoreOf?: (internId: string) => number,
  /** The live hiring-fee setting; these are offers not yet paid. */
  feeSetting?: PerHireFeeSetting,
): Map<string, CompanyMoney> {
  const out = new Map<string, CompanyMoney>();
  for (const employerId of employerIds) {
    const mine = proposals.filter((p) => p.employerId === employerId);
    const received = payments.filter((p) => p.employerId === employerId && isSettledStatus(p.status));
    // A refunded order still counts as paid coverage: a refund never makes the company owe it again.
    const paid = settledOrders(received);
    const refundedInr = received.reduce((sum, p) => sum + toInrMinor(orderRefunds(p).refundedMinor, p.currency), 0);

    let last: PaymentLike | null = null;
    for (const p of received) {
      const at = iso(p.paidAt ?? p.createdAt);
      if (at && (!last || at > (iso(last.paidAt ?? last.createdAt) ?? ""))) last = p;
    }

    let amountLeft = 0;
    let leftBy: Money = NO_MONEY;
    const dueDates: string[] = [];

    for (const p of mine.filter((x) => x.status === "accepted" || x.status === "processing")) {
      const offer = parseOffer(p.offerDetails, p.currency);
      const upfront = acceptedLineCharge(offer, "upfront", { feeSetting, bandScore: _scoreOf?.(p.internId) }).totalMinor;
      amountLeft += toInrMinor(upfront, offer.currency);
      leftBy = addMoney(leftBy, upfront, offer.currency);
      if (offer.startDate) dueDates.push(offer.startDate);
    }

    for (const d of monthlyDues(mine, paid)) {
      const p = mine.find((x) => x.id === d.proposalId);
      if (!p) continue;
      const offer = parseOffer(p.offerDetails, p.currency);
      const instalment = acceptedLineCharge(offer, "monthly", { firstPayment: false }).totalMinor;
      amountLeft += toInrMinor(instalment * (d.months - d.monthsPaid), offer.currency);
      leftBy = addMoney(leftBy, instalment * (d.months - d.monthsPaid), offer.currency);
      const next = d.plan === "postpaid" ? d.dueOn : addMonthsIso(offer.startDate, d.monthsPaid);
      if (next) dueDates.push(next);
    }

    dueDates.sort();
    out.set(employerId, {
      lastPaymentAt: last ? iso(last.paidAt ?? last.createdAt) : null,
      lastPaymentInrMinor: last ? toInrMinor(last.amountMinor, last.currency) : null,
      nextDueDate: dueDates[0] ?? null,
      amountLeftInrMinor: amountLeft,
      refundedInrMinor: refundedInr,
      lastPayment: last ? { minor: last.amountMinor, currency: String(last.currency || "INR").toUpperCase() } : null,
      amountLeft: leftBy,
      refunded: received.reduce((m, p) => addMoney(m, orderRefunds(p).refundedMinor, p.currency), NO_MONEY),
    });
  }
  return out;
}
