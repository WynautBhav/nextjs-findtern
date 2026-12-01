import { placeOfSupply } from "./gst.ts";
import type { BuyerFields } from "./invoice-buyer.ts";
import { displayInvoiceNumber, LEGACY_INVOICE_CUTOFF, legacyInvoiceNumbers, type InvoiceInput, type InvoiceLine, type InvoiceSeller } from "./invoice.ts";
import { recordedUpfrontDiscountOf } from "./upfront-discount.ts";
import { billingPlanOf, orderNotes, postpaidMonthsPaid, recordedFeeOf } from "./billing-plan.ts";
import { hireInvoiceLines } from "./invoice-lines.ts";
import { formatMoney } from "./format.ts";
import { isSubscriptionOrderRaw } from "./employer-subscription.ts";
import { parseOffer } from "./offer.ts";
import { feeRateLabel, fullTimeRate } from "./checkout.ts";
import { subscriptionLineLabel } from "./subscription/order.ts";
import { orderProposalIds } from "./order-ids.ts";
import { discountLabel, paymentFeeMinor, paymentPromo } from "./admin/payment-promo.ts";

/**
 * The one place an employer payment becomes an invoice number, a description
 * its lines and its promo note. The employer's Orders page and the admin ledger
 * both call `employerInvoices` (one batch, linear in the payments) or
 * `employerInvoice` (one payment), so the two copies cannot drift apart.
 * Pure (no DB, no React).
 */

export type InvoicePayment = {
  id: string;
  orderId: string;
  invoiceNumber?: string | null;
  status: string;
  paidAt: Date | null;
  amountMinor: number;
  raw: unknown;
};

/** A hire as the invoice sees it: the proposal's offer, the candidate and the project. */
export type InvoiceHire = {
  proposalId: string;
  offerDetails: unknown;
  currency: string | null;
  who: string;
  projectName: string | null;
};

/** Paid payments whose number is DDMMYY-NN: before the cut-over or with no stored number. */
export const needsLegacyNumber = (p: { status: string; paidAt: Date | null; invoiceNumber?: string | null }) =>
  p.status === "paid" && Boolean(p.paidAt) && (p.paidAt! < LEGACY_INVOICE_CUTOFF || !p.invoiceNumber);

const isPaid = (p: { status: string }) => p.status === "paid";

export type EmployerInvoice = {
  number: string;
  description: string;
  monthly: boolean;
  lines: InvoiceLine[];
  hireNames: string[];
  projects: string[];
  /** The promo note the invoice prints (code, or legacy "Discount (10%)"); null when none. */
  promo: { code: string; discountMinor: number | null } | null;
};

type Input = {
  /** The payments to look for this hire's earlier instalments in (at least this employer's). */
  allPayments: readonly InvoicePayment[];
  /** Paid refs of EVERY employer payment that gets a legacy DDMMYY-NN number (see `needsLegacyNumber`): the NN counts them all. */
  legacyPaid: readonly { orderId: string; paidAt: Date | string | null }[];
  hires: ReadonlyMap<string, InvoiceHire>;
};

/** Everything that is the same for every payment, computed once. */
function prepare({ allPayments, legacyPaid, hires }: Input) {
  const legacyNumbers = legacyInvoiceNumbers(legacyPaid);
  // proposal id -> paid payments covering it, so "earlier instalments" is a short scan, not all payments.
  const paidByProposal = new Map<string, InvoicePayment[]>();
  for (const o of allPayments) {
    if (!isPaid(o) || !o.paidAt) continue;
    for (const id of new Set(orderProposalIds(o.raw as Record<string, unknown> | null))) {
      const list = paidByProposal.get(id);
      if (list) list.push(o);
      else paidByProposal.set(id, [o]);
    }
  }
  return (p: InvoicePayment): EmployerInvoice => build(p, hires, legacyNumbers, paidByProposal, legacyPaid);
}

function build(
  p: InvoicePayment,
  hires: ReadonlyMap<string, InvoiceHire>,
  legacyNumbers: ReadonlyMap<string, { number: string; paidAtMs: number }>,
  paidByProposal: ReadonlyMap<string, readonly InvoicePayment[]>,
  legacyPaid: Input["legacyPaid"],
): EmployerInvoice {
  if (isSubscriptionOrderRaw(p.raw)) return buildSubscription(p, legacyNumbers, legacyPaid);
  const ids = orderProposalIds(p.raw as Record<string, unknown> | null);
  const rows = ids.map((id) => hires.get(id)).filter((r): r is InvoiceHire => Boolean(r));
  const { mode } = orderNotes(p.raw);
  const feeOrder = mode === "hiring_fee";
  const monthly = mode === "monthly";

  const promoFacts = paymentPromo(p.raw, undefined, p.amountMinor);
  const promoCode = discountLabel(promoFacts, p.amountMinor, paymentFeeMinor(p.raw));
  // With no code, the discount row IS the upfront discount, and the lines print before it: the stipend line must not say "after" it.
  const upfrontShownBelow = !promoFacts.code && promoFacts.discountMinor > 0;

  const lines: InvoiceLine[] = rows.flatMap((r) => {
    const offer = parseOffer(r.offerDetails as never, r.currency as never);
    if (offer.fullTime) {
      return [
        {
          label: `${r.who} - Full time consulting fee (${feeRateLabel(fullTimeRate(offer.fullTime))} of the total mentioned CTC)`,
          detail: offer.fullTime.annualCtcMinor
            ? `${offer.roleTitle || "Full-time role"} · Annual CTC ${formatMoney(offer.fullTime.annualCtcMinor, offer.currency, { zeroLabel: false })}`
            : offer.roleTitle || null,
          amountMinor: rows.length === 1 ? p.amountMinor : null,
        },
      ];
    }
    // Payments for this hire that settled before this one: the first carries the hiring fee.
    const earlier = (paidByProposal.get(r.proposalId) ?? []).filter(
      (o) =>
        o.id !== p.id &&
        Boolean(o.paidAt && p.paidAt) &&
        (o.paidAt!.getTime() < p.paidAt!.getTime() || (o.paidAt!.getTime() === p.paidAt!.getTime() && o.orderId < p.orderId)),
    );
    const paymentIndex = earlier.length;
    // The fee this hire's paid order recorded (older orders: none, so the offer's own fee, as charged then).
    const feeMinor = recordedFeeOf(r.proposalId, paidByProposal.get(r.proposalId) ?? []);
    // Post-paid hire: the first order is the hiring charge (+ Month 1 when its notes say so), each later one is month k
    // (k counts months paid before this order, not payments: an old fee-only order pays no month).
    if (feeOrder || (monthly && billingPlanOf(r.proposalId, paidByProposal.get(r.proposalId) ?? []) === "postpaid")) {
      const k = postpaidMonthsPaid(r.proposalId, earlier) + 1;
      return hireInvoiceLines({
        who: r.who,
        roleTitle: offer.roleTitle,
        projectName: r.projectName ?? "Project",
        offer,
        monthly: !feeOrder,
        paymentIndex,
        chargedMinor: rows.length === 1 ? p.amountMinor : null,
        postpaid: feeOrder ? "fee" : k,
        withMonth1: feeOrder && orderNotes(p.raw).firstMonthIds.includes(r.proposalId),
        feeMinor,
      });
    }
    return hireInvoiceLines({
      who: r.who,
      roleTitle: offer.roleTitle,
      projectName: r.projectName ?? "Project",
      offer,
      monthly,
      paymentIndex,
      chargedMinor: rows.length === 1 ? p.amountMinor : null,
      feeMinor,
      upfrontDiscountMinor: monthly || upfrontShownBelow ? 0 : recordedUpfrontDiscountOf(p.raw, r.proposalId),
    });
  });

  const hit = needsLegacyNumber(p) ? legacyNumbers.get(p.orderId) : undefined;
  const number = hit && p.paidAt && hit.paidAtMs === p.paidAt.getTime() ? hit.number : displayInvoiceNumber(p, legacyPaid);

  return {
    number,
    description: `Intern hiring services${feeOrder ? (orderNotes(p.raw).firstMonthIds.length ? " - hiring charge + Month 1 charge" : " - hiring charge") : monthly ? " - monthly instalment" : ""}`,
    monthly,
    lines,
    hireNames: rows.map((r) => r.who).filter(Boolean),
    projects: Array.from(new Set(rows.map((r) => r.projectName ?? "Project"))),
    promo: promoCode ? { code: promoCode, discountMinor: promoFacts.discountMinor || null } : null,
  };
}

/**
 * A Findtern Pro subscription is not a hire: one line for the plan (its length is frozen on the order), no candidates,
 * no projects, never an instalment. The number and the promo note come from the same helpers a hire invoice uses.
 */
function buildSubscription(
  p: InvoicePayment,
  legacyNumbers: ReadonlyMap<string, { number: string; paidAtMs: number }>,
  legacyPaid: Input["legacyPaid"],
): EmployerInvoice {
  const days = Number((p.raw as { periodDays?: unknown }).periodDays);
  const periodDays = Number.isInteger(days) && days > 0 ? days : 365;
  const hit = needsLegacyNumber(p) ? legacyNumbers.get(p.orderId) : undefined;
  const number = hit && p.paidAt && hit.paidAtMs === p.paidAt.getTime() ? hit.number : displayInvoiceNumber(p, legacyPaid);
  const promoFacts = paymentPromo(p.raw, undefined, p.amountMinor);
  const promoCode = discountLabel(promoFacts, p.amountMinor);
  return {
    number,
    description: "Findtern Pro subscription",
    monthly: false,
    lines: [{ label: subscriptionLineLabel(periodDays), detail: "Employer subscription · CGPA filter, college filter and sort", amountMinor: p.amountMinor }],
    hireNames: [],
    projects: [],
    promo: promoCode ? { code: promoCode, discountMinor: promoFacts.discountMinor || null } : null,
  };
}

/** One payment's invoice. Prefer `employerInvoices` for a list: it prepares the shared lookups once. */
export function employerInvoice(input: Input & { payment: InvoicePayment }): EmployerInvoice {
  return prepare(input)(input.payment);
}

/**
 * Whether a paid order gets an invoice: money was received, or a promo code paid it (a ₹0 order a code covered is
 * still billed, showing the code). A ₹0 order with no code (a test order) has nothing to bill.
 */
export function invoicedPayment(p: { amountMinor: number; raw: unknown }): boolean {
  return p.amountMinor > 0 || paymentPromo(p.raw).discountMinor > 0;
}

/** The invoices of many payments at once, keyed by payment id. Linear in the number of payments. */
export function employerInvoices(input: Input & { payments: readonly InvoicePayment[] }): Map<string, EmployerInvoice> {
  const make = prepare(input);
  const out = new Map<string, EmployerInvoice>();
  for (const p of input.payments) out.set(p.id, make(p));
  return out;
}

/**
 * The printable input of an employer's tax invoice, from the invoice `employerInvoice(s)` built and the payment it is for.
 * The employer's Orders page and the admin ledger row both call this, so the two copies cannot print differently.
 */
export function employerInvoiceInput(a: {
  invoice: Pick<EmployerInvoice, "number" | "description" | "lines" | "promo">;
  payment: { orderId: string; paymentId?: string | null; currency: string; amountMinor: number; paidAt: Date | null };
  buyer: BuyerFields;
  seller: InvoiceSeller;
  /** Timesheet-surplus credit used on this order (lib/employer-credit orderCredits): amount and month only. */
  credits?: { label: string; minor: number }[];
}): InvoiceInput {
  const { invoice, payment, buyer } = a;
  return {
    invoiceNo: invoice.number,
    date: payment.paidAt ?? new Date(),
    orderId: payment.orderId,
    paymentId: payment.paymentId,
    currency: payment.currency,
    amountMinor: payment.amountMinor,
    description: invoice.description,
    lines: invoice.lines.length ? invoice.lines : undefined,
    promo: invoice.promo,
    credits: a.credits?.length ? a.credits : undefined,
    seller: a.seller,
    buyer: { ...buyer, place: placeOfSupply({ ...buyer, currency: payment.currency }) },
  };
}
