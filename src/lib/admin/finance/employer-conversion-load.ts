import { and, eq, inArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { realEmployerId } from "@/lib/admin/scope";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { conversionRows, type ConversionRow } from "@/lib/admin/finance/employer-conversion";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * The facts behind Billing › Employers › Full-time conversion: every offer of a real company that names the internship it
 * converts (offer_details.fullTimeOffer.baseProposalId; `conversionRows` re-checks it with the PPO rule) and those companies'
 * orders, so a paid fee is found the way checkout records it.
 */
export async function loadEmployerConversions(): Promise<ConversionRow[]> {
  const db = getDb();
  const pr = schema.proposals;
  const E = schema.employers;
  const offers = await db
    .select({ id: pr.id, status: pr.status, hiredAt: pr.hiredAt, employerId: pr.employerId, internId: pr.internId, offerDetails: pr.offerDetails, currency: pr.currency, createdAt: pr.createdAt, company: E.companyName, fpoc: E.primaryContactName, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(pr)
    .innerJoin(E, eq(E.id, pr.employerId))
    .leftJoin(schema.users, eq(schema.users.id, pr.internId))
    .where(and(realEmployerId(pr.employerId), sql`jsonb_typeof(${pr.offerDetails} -> 'fullTimeOffer' -> 'baseProposalId') = 'string'`));
  if (offers.length === 0) return [];
  const P = schema.employerPayments;
  const [orders, numbered] = await Promise.all([
    db
      .select({ id: P.id, employerId: P.employerId, status: P.status, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt })
      .from(P)
      .where(inArray(P.employerId, [...new Set(offers.map((o) => o.employerId))])),
    // The invoice number exactly as Employers › Invoices shows it (same batch builder as the employer's own Orders page).
    loadOrders().then((r) => new Map(r.rows.map((o) => [o.id, o.displayNumber ?? o.invoiceNumber ?? null]))),
  ]);
  return conversionRows(
    offers.map((o) => ({
      proposalId: o.id,
      status: o.status ?? "",
      hiredAt: iso(o.hiredAt),
      employerId: o.employerId,
      company: o.company?.trim() || "Company",
      fpoc: o.fpoc?.trim() || null,
      internId: o.internId ?? null,
      candidate: `${o.firstName ?? ""} ${o.lastName ?? ""}`.trim() || "Candidate",
      offerDetails: o.offerDetails,
      currency: o.currency,
      sentAt: iso(o.createdAt),
    })),
    orders.map((o) => ({ id: o.id, employerId: o.employerId, status: o.status, amountMinor: o.amountMinor, currency: o.currency, raw: o.raw, paidAt: iso(o.paidAt), invoiceNumber: numbered.get(o.id) ?? null })),
  );
}
