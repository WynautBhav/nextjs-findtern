import { desc, eq, inArray } from "drizzle-orm";

import { orderRefunds } from "@/lib/refund-accounting";
import { orderCredits } from "@/lib/employer-credit";
import { getDb, schema } from "@/lib/db";
import { orderProposalIds } from "@/lib/order-ids";
import { employerInvoices, needsLegacyNumber } from "@/lib/employer-invoice";
import { loadInvoiceHires } from "@/lib/employer-invoice-hires";
import type { AdminInvoiceRow } from "@/lib/admin/invoice-rows";
import { orderReview } from "@/lib/payment-flags";
import { discountLabel, paymentFeeMinor, paymentPromo } from "@/lib/admin/payment-promo";
import { loadPromoTerms } from "@/lib/admin/payment-audit-load";
import { passThroughMinorOf } from "@/lib/admin/revenue";
import { isTestEmployer } from "@/lib/admin/scope";
import { orderInternsLabel } from "@/lib/admin/order-list";
import { invoiceBuyerOf } from "@/lib/invoice-buyer";
import { notManualInvoice } from "@/lib/payroll-invoice";
import { waiverFlagOf } from "@/lib/full-waiver";
import { paymentMetaByOrder, type LinkedProposal, type PaymentMeta } from "@/lib/admin/payment-kind";

/**
 * Kind, channel, hiring fee and paid state for these orders: two queries however many orders (the links, then the
 * proposals they and the orders' own notes name), then the pure rules in lib/admin/payment-kind.
 */
export async function loadPaymentMeta(orders: readonly { id: string; status: string; currency: string | null; raw: unknown }[]): Promise<Map<string, PaymentMeta>> {
  if (orders.length === 0) return new Map();
  const db = getDb();
  const links = await db
    .select({ paymentId: schema.employerPaymentProposals.paymentId, proposalId: schema.employerPaymentProposals.proposalId })
    .from(schema.employerPaymentProposals)
    .where(inArray(schema.employerPaymentProposals.paymentId, orders.map((o) => o.id)));
  const ids = [...new Set([...links.map((l) => l.proposalId), ...orders.flatMap((o) => orderProposalIds(o.raw as Record<string, unknown> | null))])];
  const proposals: LinkedProposal[] = ids.length
    ? (await db
        .select({ proposalId: schema.proposals.id, driveId: schema.proposals.driveId, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency })
        .from(schema.proposals)
        .where(inArray(schema.proposals.id, ids)))
    : [];
  return paymentMetaByOrder(orders, links, proposals);
}

/** Rows plus the ids of test-employer orders: listed, but not revenue (lib/admin/revenue). */
export async function loadOrders(): Promise<{ rows: AdminInvoiceRow[]; uncounted: Set<string> }> {
  const db = getDb();

  const rawOrders = await db
    .select({
      id: schema.employerPayments.id,
      invoiceNumber: schema.employerPayments.invoiceNumber,
      orderId: schema.employerPayments.orderId,
      paymentId: schema.employerPayments.paymentId,
      gateway: schema.employerPayments.gateway,
      amountMinor: schema.employerPayments.amountMinor,
      currency: schema.employerPayments.currency,
      status: schema.employerPayments.status,
      paidAt: schema.employerPayments.paidAt,
      createdAt: schema.employerPayments.createdAt,
      employerId: schema.employerPayments.employerId,
      companyName: schema.employers.companyName,
      companyEmail: schema.employers.companyEmail,
      countryCode: schema.employers.countryCode,
      phoneNumber: schema.employers.phoneNumber,
      gstNumber: schema.employers.gstNumber,
      country: schema.employers.country,
      city: schema.employers.city,
      state: schema.employers.state,
      billingPincode: schema.employers.billingPincode,
      raw: schema.employerPayments.raw,
    })
    .from(schema.employerPayments)
    .leftJoin(schema.employers, eq(schema.employers.id, schema.employerPayments.employerId))
    // A payroll invoice is not a checkout order and has no GST tax invoice: those live in Invoices.
    .where(notManualInvoice(schema.employerPayments.raw))
    .orderBy(desc(schema.employerPayments.createdAt));

  // Which interns each order paid for (legacy showed them on every order); the loader the employer's page uses.
  const hires = await loadInvoiceHires(db, rawOrders);
  const meta = await loadPaymentMeta(rawOrders);
  // The same batch builder the employer's Orders page calls, so number, lines and promo note match their copy.
  const legacyPaid = rawOrders.filter(needsLegacyNumber);
  const invoices = employerInvoices({
    payments: rawOrders.filter((o) => o.status === "paid" && o.amountMinor > 0),
    allPayments: rawOrders,
    legacyPaid,
    hires,
  });

  const terms = await loadPromoTerms(rawOrders.map((o) => paymentPromo(o.raw, undefined, o.amountMinor).code));
  const uncounted = new Set(rawOrders.filter((o) => isTestEmployer({ id: o.employerId, companyEmail: o.companyEmail })).map((o) => o.id));
  const rows = rawOrders.map((o) => {
    // New-app promo objects and legacy order notes (ADM-02/13).
    const promo = paymentPromo(o.raw, undefined, o.amountMinor);
    const invoiced = o.status === "paid" && o.amountMinor > 0;
    const inv = invoiced ? (invoices.get(o.id) ?? null) : null;
    return {
      displayNumber: inv?.number ?? null,
      invoiceDescription: inv?.description,
      invoiceLines: inv?.lines,
      invoicePromo: inv ? inv.promo : undefined,
      invoiceCredits: inv ? orderCredits(o.raw).map(({ label, minor }) => ({ label, minor })) : undefined,
      id: o.id,
      kind: meta.get(o.id)?.kind,
      channel: meta.get(o.id)?.channel,
      hiringFeeMinor: meta.get(o.id)?.hiringFeeMinor,
      paidState: meta.get(o.id)?.paidState,
      invoiceNumber: o.invoiceNumber,
      orderId: o.orderId,
      paymentId: o.paymentId,
      gateway: o.gateway,
      waivedMinor: waiverFlagOf(o.raw)?.waivedMinor ?? null,
      amountMinor: o.amountMinor,
      passThroughMinor: passThroughMinorOf(o.raw),
      refundedMinor: orderRefunds(o).refundedMinor,
      timesheetCredits: orderCredits(o.raw).map(({ label, minor }) => ({ label, minor })),
      currency: o.currency || "INR",
      status: o.status,
      paidAt: o.paidAt ? o.paidAt.toISOString() : null,
      createdAt: o.createdAt ? o.createdAt.toISOString() : null,
      partyId: o.employerId,
      interns: orderInternsLabel(o.raw, orderProposalIds(o.raw).map((id) => hires.get(id)?.who).filter((who): who is string => Boolean(who))),
      promoCode: promo.code,
      promoTerms: promo.code ? (terms.get(promo.code.toLowerCase()) ?? null) : null,
      discountMinor: promo.discountMinor,
      discountLabel: discountLabel(promo, o.amountMinor, paymentFeeMinor(o.raw)),
      // The settle flag, a second payment for the order, a refused amount: each in words, for the badge, filter and CSV.
      needsReview: orderReview(o.raw).flagged,
      reviewReasons: orderReview(o.raw).reasons.map((r) => r.label),
      partyName: o.companyName || "Unknown employer",
      partyEmail: o.companyEmail || "-",
      partyPhone: o.phoneNumber ? `${o.countryCode ?? ""} ${o.phoneNumber}`.trim() : null,
      // The issued invoice's own buyer block (snapshot at settle), else the live profile.
      buyer: invoiceBuyerOf(o.raw, {
        companyName: o.companyName || "Unknown employer",
        companyEmail: o.companyEmail,
        gstNumber: o.gstNumber,
        country: o.country,
        city: o.city,
        state: o.state,
        billingPincode: o.billingPincode,
      }),
    };
  });
  return { rows, uncounted };
}

