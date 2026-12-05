import { and, eq, inArray, or, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { acceptedLineCharge } from "@/lib/accepted-charge";
import { orderNotes } from "@/lib/billing-plan";
import { isSubscriptionOrderRaw } from "@/lib/employer-subscription";
import { parseOffer } from "@/lib/offer";
import { orderProposalIds } from "@/lib/order-ids";
import { orderReview } from "@/lib/payment-flags";
import { notManualInvoice } from "@/lib/payroll-invoice";
import { getPerHireFeeSetting } from "@/lib/platform-settings";
import { SETTLED_STATUSES } from "@/lib/refund-accounting";
import { phoneText } from "@/lib/admin/contacts";
import { orderInternsLabel } from "@/lib/admin/order-list";
import { realEmployerId } from "@/lib/admin/scope";
import { creditLabel } from "@/lib/employer-credit";
import { refundCases, type CaseOrder, type CaseProposal, type RefundCase } from "@/lib/admin/finance/employer-refund-cases";

const name = (f: string | null, l: string | null) => `${f ?? ""} ${l ?? ""}`.trim() || "Candidate";
const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * The facts behind Billing › Employers › Refunds, from the DB: every checkout order that took money (or that a refused
 * payment reached), the offers a not-all-hired order paid for, and every timesheet credit. Test employers are out, as on
 * every money screen. A payroll invoice is not a checkout order (it is in Invoices), as on Payments.
 */
export async function loadEmployerRefundCases(): Promise<RefundCase[]> {
  const db = getDb();
  const P = schema.employerPayments;
  const E = schema.employers;
  const C = schema.employerCredits;
  const [orders, credits, feeSetting] = await Promise.all([
    db
      .select({ id: P.id, orderId: P.orderId, employerId: P.employerId, status: P.status, amountMinor: P.amountMinor, currency: P.currency, gateway: P.gateway, paidAt: P.paidAt, createdAt: P.createdAt, raw: P.raw, company: E.companyName, email: E.companyEmail, cc: E.countryCode, phone: E.phoneNumber })
      .from(P)
      .leftJoin(E, eq(E.id, P.employerId))
      .where(
        and(
          realEmployerId(P.employerId),
          notManualInvoice(P.raw),
          or(and(inArray(P.status, SETTLED_STATUSES), sql`${P.amountMinor} > 0`), sql`${P.raw} ? 'duplicatePayments'`, sql`${P.raw} ? 'amountMismatches'`),
        ),
      ),
    db
      .select({ id: C.id, employerId: C.employerId, proposalId: C.proposalId, status: C.status, monthStart: C.monthStart, monthIndex: C.monthIndex, currency: C.currency, hoursPaid: C.hoursPaid, hoursWorked: C.hoursWorked, amountMinor: C.amountMinor, reason: C.reason, referenceId: C.referenceId, createdAt: C.createdAt, resolvedAt: C.resolvedAt, company: E.companyName, email: E.companyEmail, cc: E.countryCode, phone: E.phoneNumber, firstName: schema.users.firstName, lastName: schema.users.lastName })
      .from(C)
      .leftJoin(E, eq(E.id, C.employerId))
      .leftJoin(schema.proposals, eq(schema.proposals.id, C.proposalId))
      .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
      .where(realEmployerId(C.employerId)),
    getPerHireFeeSetting(),
  ]);

  // Who each order paid for: the offers its notes name and the ones linked to it (older orders only have the link).
  const links = orders.length
    ? await db.select({ paymentId: schema.employerPaymentProposals.paymentId, proposalId: schema.employerPaymentProposals.proposalId }).from(schema.employerPaymentProposals).where(inArray(schema.employerPaymentProposals.paymentId, orders.map((o) => o.id)))
    : [];
  const idsOf = new Map(orders.map((o) => [o.id, new Set(orderProposalIds(o.raw as Record<string, unknown> | null))]));
  for (const l of links) idsOf.get(l.paymentId)?.add(l.proposalId);
  const allIds = [...new Set([...idsOf.values()].flatMap((s) => [...s]))];
  const who = new Map(
    (allIds.length
      ? await db.select({ id: schema.proposals.id, firstName: schema.users.firstName, lastName: schema.users.lastName }).from(schema.proposals).leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId)).where(inArray(schema.proposals.id, allIds))
      : []
    ).map((p) => [p.id, name(p.firstName, p.lastName)]),
  );
  // The offers behind a not-all-hired order, with each one's list charge under the order's pay mode (the share's weight).
  const flagged = orders.filter((o) => orderReview(o.raw as Record<string, unknown> | null).reasons.some((r) => r.code === "not_all_hired"));
  const ids = [...new Set(flagged.flatMap((o) => orderProposalIds(o.raw as Record<string, unknown> | null)))];
  const offers = ids.length
    ? await db
        .select({ id: schema.proposals.id, status: schema.proposals.status, hiredAt: schema.proposals.hiredAt, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency, firstName: schema.users.firstName, lastName: schema.users.lastName })
        .from(schema.proposals)
        .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
        .where(inArray(schema.proposals.id, ids))
    : [];
  const modeOf = new Map<string, "upfront" | "monthly" | "postpaid">();
  for (const o of flagged) {
    const m = orderNotes(o.raw).mode;
    for (const id of orderProposalIds(o.raw as Record<string, unknown> | null)) modeOf.set(id, m === "hiring_fee" ? "postpaid" : m === "monthly" ? "monthly" : "upfront");
  }
  const proposals = new Map<string, CaseProposal>(
    offers.map((p) => {
      let weightMinor = 0;
      try {
        weightMinor = Math.round(acceptedLineCharge(parseOffer(p.offerDetails, p.currency), modeOf.get(p.id) ?? "upfront", { feeSetting }).totalMinor);
      } catch {
        weightMinor = 0; // An offer that no longer prices: the share falls back to equal parts.
      }
      return [p.id, { id: p.id, status: p.status ?? "", hiredAt: iso(p.hiredAt), candidate: name(p.firstName, p.lastName), weightMinor }];
    }),
  );

  const caseOrders: CaseOrder[] = orders.map((o) => ({
    id: o.id,
    orderId: o.orderId,
    employerId: o.employerId,
    company: o.company?.trim() || "Unknown employer",
    email: o.email,
    phone: phoneText(o.cc, o.phone),
    status: o.status,
    amountMinor: o.amountMinor,
    currency: o.currency || "INR",
    gateway: o.gateway,
    paidAt: iso(o.paidAt),
    createdAt: iso(o.createdAt),
    raw: o.raw,
    pro: isSubscriptionOrderRaw(o.raw),
    candidates: orderInternsLabel(o.raw, [...(idsOf.get(o.id) ?? [])].map((id) => who.get(id)).filter((w): w is string => Boolean(w))),
  }));

  return refundCases({
    orders: caseOrders,
    proposals,
    credits: credits.map((c) => ({
      id: c.id,
      employerId: c.employerId,
      company: c.company?.trim() || "Unknown employer",
      email: c.email,
      phone: phoneText(c.cc, c.phone),
      candidate: name(c.firstName, c.lastName),
      month: `${creditLabel(c.monthStart).replace(/^Credit from /, "").replace(/^Credit$/, "") || "month"} (month ${c.monthIndex})`,
      status: c.status,
      amountMinor: c.amountMinor,
      currency: c.currency,
      hoursPaid: Number(c.hoursPaid),
      hoursWorked: Number(c.hoursWorked),
      reason: c.reason,
      referenceId: c.referenceId,
      createdAt: iso(c.createdAt),
      resolvedAt: iso(c.resolvedAt),
      proposalId: c.proposalId,
      monthIndex: c.monthIndex,
    })),
  });
}
