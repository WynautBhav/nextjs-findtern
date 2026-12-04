import { fullTimeFeeMinor, fullTimeRate } from "../../checkout.ts";
import { orderNotes } from "../../billing-plan.ts";
import { isHiredProposal } from "../../hire-status.ts";
import { parseOffer } from "../../offer.ts";
import { settledOrders } from "../../refund-accounting.ts";
import { isPpoOffer } from "../dashboard-board-pure.ts";
import { addMoney, NO_MONEY, type Money } from "../billing/currency.ts";

/**
 * Billing › Employers › Full-time conversion (owner tab list, 4 Dec 2026): every full-time offer that converts a hired
 * intern (the PPO rule, `isPpoOffer`), with its fee worked out exactly as checkout charges it (`fullTimeFeeMinor` of the
 * CTC at the offer's stamped rate) and whether it has been paid. Pure: the loader plugs the data in.
 */

export type ConversionStatus = "offered" | "awaiting" | "paid" | "unpaid_hire" | "closed";
export const CONVERSION_STATUS_LABEL: Record<ConversionStatus, string> = {
  offered: "Offer sent",
  awaiting: "Awaiting payment",
  paid: "Paid",
  unpaid_hire: "Hired, no payment found",
  closed: "Declined or withdrawn",
};

export type ConversionOffer = {
  proposalId: string;
  status: string;
  hiredAt: string | null;
  employerId: string;
  company: string;
  fpoc: string | null;
  candidate: string;
  offerDetails: unknown;
  currency: string | null;
  sentAt: string | null;
};
export type ConversionOrder = { id: string; employerId: string; status: string; amountMinor: number; currency: string; raw: unknown; paidAt: string | null };

export type ConversionRow = {
  proposalId: string;
  employerId: string;
  company: string;
  fpoc: string | null;
  candidate: string;
  role: string;
  currency: "INR" | "USD";
  ctcMinor: number | null;
  /** e.g. 0.0833; the rate checkout charges for this offer. */
  rate: number;
  feeMinor: number;
  status: ConversionStatus;
  /** The paid order that carried the fee, for its invoice. */
  orderRowId: string | null;
  paidAt: string | null;
  sentAt: string | null;
};

const OFFERED = new Set(["sent", "interview_scheduled", "draft"]);
const AWAITING = new Set(["accepted", "processing"]);

export function conversionRows(offers: readonly ConversionOffer[], orders: readonly ConversionOrder[]): ConversionRow[] {
  const paidOf = new Map<string, ConversionOrder>();
  for (const o of settledOrders(orders)) {
    for (const id of orderNotes(o.raw).ids) {
      const had = paidOf.get(id);
      if (!had || String(o.paidAt ?? "") < String(had.paidAt ?? "")) paidOf.set(id, o);
    }
  }
  const out: ConversionRow[] = [];
  for (const p of offers) {
    const offer = parseOffer(p.offerDetails as never, p.currency as never);
    if (!offer.fullTime || !isPpoOffer(p.offerDetails, true)) continue;
    const rate = fullTimeRate(offer.fullTime);
    const ctc = offer.fullTime.annualCtcMinor;
    const paid = paidOf.get(p.proposalId) ?? null;
    const st = (p.status ?? "").toLowerCase();
    const status: ConversionStatus = paid ? "paid" : isHiredProposal(p) ? "unpaid_hire" : AWAITING.has(st) ? "awaiting" : OFFERED.has(st) ? "offered" : "closed";
    out.push({
      proposalId: p.proposalId,
      employerId: p.employerId,
      company: p.company,
      fpoc: p.fpoc,
      candidate: p.candidate,
      role: offer.roleTitle || "Full-time role",
      currency: offer.currency === "USD" ? "USD" : "INR",
      ctcMinor: ctc,
      rate,
      feeMinor: fullTimeFeeMinor(ctc ?? 0, rate),
      status,
      orderRowId: paid?.id ?? null,
      paidAt: paid?.paidAt ?? null,
      sentAt: p.sentAt,
    });
  }
  const rank: Record<ConversionStatus, number> = { awaiting: 0, unpaid_hire: 1, offered: 2, paid: 3, closed: 4 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || String(b.paidAt ?? b.sentAt ?? "").localeCompare(String(a.paidAt ?? a.sentAt ?? "")));
}

/** The header line's figures, ₹ and $ apart: fees received, and fees still to come on accepted or hired offers. */
export function conversionSummary(rows: readonly ConversionRow[]): { paid: Money; due: Money; counts: Record<ConversionStatus, number> } {
  let paid = NO_MONEY;
  let due = NO_MONEY;
  const counts: Record<ConversionStatus, number> = { offered: 0, awaiting: 0, paid: 0, unpaid_hire: 0, closed: 0 };
  for (const r of rows) {
    counts[r.status] += 1;
    if (r.status === "paid") paid = addMoney(paid, r.feeMinor, r.currency);
    else if (r.status === "awaiting" || r.status === "unpaid_hire") due = addMoney(due, r.feeMinor, r.currency);
  }
  return { paid, due, counts };
}
