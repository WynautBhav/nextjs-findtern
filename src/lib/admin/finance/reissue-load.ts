import { and, desc, eq, gt, isNotNull } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { notManualInvoice } from "@/lib/payroll-invoice";
import { buyerChanged, currentBuyerOf, frozenBuyerOf, reissuePlan, type PartyKind, type TaxBuyer } from "./reissue";

/** One paid rupee invoice whose buyer's GSTIN or state has changed since it was issued: a row of the admin "Needs re-issue" queue. */
export type ReissueCandidate = {
  kind: PartyKind;
  /** employer_payments.id or intern_payments.id (the `kind` says which table). */
  paymentId: string;
  invoiceNumber: string;
  partyId: string;
  partyName: string;
  paidAt: string | null;
  amountMinor: number;
  currency: string;
  frozen: TaxBuyer;
  current: TaxBuyer;
  /** "IGST ₹X reversed; CGST ₹Y + SGST ₹Y charged". */
  summary: string;
};

/**
 * The queue. Paid ₹ invoices of employers and interns that hold a frozen buyer which now differs from the live profile
 * (`buyerChanged`: place of supply or GSTIN). Not listed, on purpose:
 *  - USD invoices (export, no GST);
 *  - rows with no frozen buyer (they already read the live profile, so nothing can differ);
 *  - colleges (seat invoices read `colleges` live, nothing is frozen to compare).
 * `alreadyCorrected`: invoice numbers that already have a tax_correction credit note, so a done row leaves the queue (the
 * original's frozen buyer never changes, so without this it would stay listed forever).
 *
 * shortcut: loads every paid employer and intern invoice and filters in memory, like the other admin ledgers; upgrade to a
 * SQL filter if the list gets slow.
 */
export async function invoicesNeedingReissue(opts: { alreadyCorrected?: ReadonlySet<string> } = {}): Promise<ReissueCandidate[]> {
  const db = getDb();
  const out: ReissueCandidate[] = [];
  const push = (c: Omit<ReissueCandidate, "summary">) => {
    if (opts.alreadyCorrected?.has(c.invoiceNumber) || !buyerChanged(c.frozen, c.current, c.currency)) return;
    const plan = reissuePlan({ invoiceNumber: c.invoiceNumber, invoiceDate: c.paidAt ?? "", amountMinor: c.amountMinor, currency: c.currency, buyer: c.frozen }, c.current);
    if (plan.needed) out.push({ ...c, summary: plan.summary });
  };

  const employers = await db
    .select({
      id: schema.employerPayments.id,
      invoiceNumber: schema.employerPayments.invoiceNumber,
      employerId: schema.employerPayments.employerId,
      amountMinor: schema.employerPayments.amountMinor,
      currency: schema.employerPayments.currency,
      paidAt: schema.employerPayments.paidAt,
      raw: schema.employerPayments.raw,
      companyName: schema.employers.companyName,
      companyEmail: schema.employers.companyEmail,
      gstNumber: schema.employers.gstNumber,
      country: schema.employers.country,
      city: schema.employers.city,
      state: schema.employers.state,
      billingPincode: schema.employers.billingPincode,
    })
    .from(schema.employerPayments)
    .leftJoin(schema.employers, eq(schema.employers.id, schema.employerPayments.employerId))
    .where(and(eq(schema.employerPayments.status, "paid"), isNotNull(schema.employerPayments.invoiceNumber), gt(schema.employerPayments.amountMinor, 0), eq(schema.employerPayments.currency, "INR"), notManualInvoice(schema.employerPayments.raw)))
    .orderBy(desc(schema.employerPayments.paidAt));
  for (const o of employers) {
    const frozen = frozenBuyerOf("employer", o.raw);
    if (!frozen) continue;
    push({
      kind: "employer", paymentId: o.id, invoiceNumber: o.invoiceNumber!, partyId: o.employerId, partyName: o.companyName || "Unknown employer",
      paidAt: o.paidAt ? o.paidAt.toISOString() : null, amountMinor: o.amountMinor, currency: o.currency, frozen,
      current: currentBuyerOf({ kind: "employer", employer: o }),
    });
  }

  const interns = await db
    .select({
      id: schema.internPayments.id,
      invoiceNumber: schema.internPayments.invoiceNumber,
      internId: schema.internPayments.internId,
      amountMinor: schema.internPayments.amountMinor,
      currency: schema.internPayments.currency,
      paidAt: schema.internPayments.paidAt,
      raw: schema.internPayments.raw,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      state: schema.internOnboarding.state,
      pinCode: schema.internOnboarding.pinCode,
    })
    .from(schema.internPayments)
    .leftJoin(schema.users, eq(schema.users.id, schema.internPayments.internId))
    .leftJoin(schema.internOnboarding, eq(schema.internOnboarding.userId, schema.internPayments.internId))
    .where(and(eq(schema.internPayments.status, "paid"), isNotNull(schema.internPayments.invoiceNumber), gt(schema.internPayments.amountMinor, 0), eq(schema.internPayments.currency, "INR")))
    .orderBy(desc(schema.internPayments.paidAt));
  for (const i of interns) {
    const frozen = frozenBuyerOf("intern", i.raw);
    if (!frozen) continue;
    push({
      kind: "intern", paymentId: i.id, invoiceNumber: i.invoiceNumber!, partyId: i.internId, partyName: `${i.firstName ?? ""} ${i.lastName ?? ""}`.trim() || "Candidate",
      paidAt: i.paidAt ? i.paidAt.toISOString() : null, amountMinor: i.amountMinor, currency: i.currency, frozen,
      current: currentBuyerOf({ kind: "intern", state: i.state, pincode: i.pinCode }),
    });
  }
  return out;
}
