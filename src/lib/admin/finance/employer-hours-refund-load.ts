import { and, eq, inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { parseOffer, todayIst } from "@/lib/offer";
import { phoneText } from "@/lib/admin/contacts";
import { activeHireWhere, realEmployerId } from "@/lib/admin/scope";
import { hoursRefundRows, type HoursRefundRow } from "@/lib/admin/finance/employer-hours-refund";
import { sheetViews, type SheetView } from "@/lib/admin/finance/stipend-sheets";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * The facts behind Billing › Employers › Refunds, from the DB: every running internship of a real company, its timesheets,
 * its company's orders and its timesheet credits. The figures come from `hoursRefundRows` (one rule, tested), the same one
 * the server re-runs before it records a refund.
 */
/** `sheets`: each hire's timesheets, oldest first, for the Timesheet window. */
export async function loadEmployerHoursRefunds(): Promise<{ rows: HoursRefundRow[]; sheets: Record<string, SheetView[]>; today: string }> {
  const db = getDb();
  const pr = schema.proposals;
  const E = schema.employers;
  const hires = await db
    .select({ id: pr.id, status: pr.status, employerId: pr.employerId, offerDetails: pr.offerDetails, currency: pr.currency, hiredAt: pr.hiredAt, company: E.companyName, fpoc: E.primaryContactName, email: E.companyEmail, cc: E.countryCode, phone: E.phoneNumber, internId: pr.internId, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(pr)
    .innerJoin(E, eq(E.id, pr.employerId))
    .leftJoin(schema.users, eq(schema.users.id, pr.internId))
    .where(and(activeHireWhere("proposals"), realEmployerId(pr.employerId)));
  const today = todayIst();
  if (hires.length === 0) return { rows: [], sheets: {}, today };

  const ids = hires.map((h) => h.id);
  const employerIds = [...new Set(hires.map((h) => h.employerId))];
  const P = schema.employerPayments;
  const T = schema.timesheets;
  const C = schema.employerCredits;
  const [orders, sheets, credits] = await Promise.all([
    db.select({ id: P.id, employerId: P.employerId, status: P.status, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt }).from(P).where(inArray(P.employerId, employerIds)),
    db.select({ id: T.id, proposalId: T.proposalId, status: T.status, periodStart: T.periodStart, periodEnd: T.periodEnd, entries: T.entries }).from(T).where(inArray(T.proposalId, ids)),
    db.select({ proposalId: C.proposalId, monthIndex: C.monthIndex, status: C.status, amountMinor: C.amountMinor }).from(C).where(inArray(C.proposalId, ids)),
  ]);

  const rows = hoursRefundRows(
    hires.map((h) => ({
      proposalId: h.id,
      status: h.status ?? "",
      employerId: h.employerId,
      company: h.company?.trim() || "Company",
      fpoc: h.fpoc?.trim() || null,
      email: h.email,
      phone: phoneText(h.cc, h.phone),
      candidate: `${h.firstName ?? ""} ${h.lastName ?? ""}`.trim() || "Candidate",
      offer: parseOffer(h.offerDetails, h.currency),
      offerDetails: h.offerDetails,
      currency: h.currency,
      hiredAt: iso(h.hiredAt),
      internId: h.internId,
    })),
    sheets.map((s) => ({ proposalId: s.proposalId, status: s.status, periodStart: s.periodStart.toISOString(), periodEnd: s.periodEnd.toISOString(), entries: s.entries })),
    orders.map((o) => ({ id: o.id, employerId: o.employerId, status: o.status, amountMinor: o.amountMinor, currency: o.currency, raw: o.raw, paidAt: iso(o.paidAt) })),
    credits.map((c) => ({ proposalId: c.proposalId, monthIndex: c.monthIndex, status: c.status, amountMinor: c.amountMinor })),
    today,
  );
  const byHire = new Map<string, typeof sheets>();
  for (const x of sheets) byHire.set(x.proposalId, [...(byHire.get(x.proposalId) ?? []), x]);
  return { rows, sheets: Object.fromEntries([...byHire].map(([id, list]) => [id, sheetViews(list)])), today };
}
