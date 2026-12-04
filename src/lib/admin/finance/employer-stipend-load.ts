import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { parseOffer, todayIst } from "@/lib/offer";
import { phoneText } from "@/lib/admin/contacts";
import { activeHireWhere, realEmployerId } from "@/lib/admin/scope";
import { stipendRows, type StipendCredit, type StipendHire, type StipendOrder, type StipendRow } from "@/lib/admin/finance/employer-stipend";
import { sheetViews } from "@/lib/admin/finance/stipend-sheets";

export type EmployerStipend = {
  rows: StipendRow[];
  /** The India day the statuses were worked out for, and the instant "Nudged 2 h ago" counts from. */
  today: string;
  nowMs: number;
  /** employerId -> ISO time of the last nudge sent to that company. */
  lastNudge: Record<string, string>;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/**
 * The facts behind Billing › Employers › Stipend, from the DB: every running internship of a real company, all orders of those
 * companies (the same set the money tree reads, so Total received agrees), each hire's latest timesheet and each company's
 * last nudge. The figures come from `stipendRows` (one rule, tested), not from here.
 */
export async function loadEmployerStipend(): Promise<EmployerStipend> {
  const db = getDb();
  const pr = schema.proposals;
  const E = schema.employers;
  const P = schema.employerPayments;
  const hireRows = await db
    .select({ id: pr.id, status: pr.status, employerId: pr.employerId, offerDetails: pr.offerDetails, currency: pr.currency, hiredAt: pr.hiredAt, company: E.companyName, fpoc: E.primaryContactName, email: E.companyEmail, cc: E.countryCode, phone: E.phoneNumber, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(pr)
    .innerJoin(E, eq(E.id, pr.employerId))
    .leftJoin(schema.users, eq(schema.users.id, pr.internId))
    .where(and(activeHireWhere("proposals"), realEmployerId(pr.employerId)));

  const employerIds = [...new Set(hireRows.map((h) => h.employerId))];
  const proposalIds = hireRows.map((h) => h.id);
  const C = schema.employerCredits;
  const [orders, sheets, nudges, credits] = employerIds.length
    ? await Promise.all([
        db.select({ id: P.id, employerId: P.employerId, status: P.status, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt }).from(P).where(inArray(P.employerId, employerIds)),
        // Newest period first, so the first row seen for a hire is its latest timesheet.
        db
          .select({ id: schema.timesheets.id, proposalId: schema.timesheets.proposalId, status: schema.timesheets.status, periodStart: schema.timesheets.periodStart, periodEnd: schema.timesheets.periodEnd, entries: schema.timesheets.entries })
          .from(schema.timesheets)
          .where(inArray(schema.timesheets.proposalId, proposalIds))
          .orderBy(desc(schema.timesheets.periodEnd), desc(schema.timesheets.periodStart)),
        db
          .select({ employerId: schema.notifications.recipientId, last: sql<Date | null>`max(${schema.notifications.createdAt})`.mapWith(schema.notifications.createdAt) })
          .from(schema.notifications)
          .where(and(eq(schema.notifications.type, "nudge"), eq(schema.notifications.recipientType, "employer"), inArray(schema.notifications.recipientId, employerIds)))
          .groupBy(schema.notifications.recipientId),
        db.select({ id: C.id, proposalId: C.proposalId, monthIndex: C.monthIndex, status: C.status, amountMinor: C.amountMinor, currency: C.currency, appliedPaymentId: C.appliedPaymentId }).from(C).where(inArray(C.proposalId, proposalIds)),
      ])
    : [[], [], [], []];
  const allSheetsOf = new Map<string, typeof sheets>();
  for (const s of sheets) allSheetsOf.set(s.proposalId, [...(allSheetsOf.get(s.proposalId) ?? []), s]);
  const creditsOf = new Map<string, StipendCredit[]>();
  for (const c of credits) creditsOf.set(c.proposalId, [...(creditsOf.get(c.proposalId) ?? []), { id: c.id, monthIndex: c.monthIndex, status: c.status, amountMinor: c.amountMinor, currency: c.currency, appliedPaymentId: c.appliedPaymentId }]);

  const sheetOf = new Map<string, StipendHire["timesheet"]>();
  for (const s of sheets) if (!sheetOf.has(s.proposalId)) sheetOf.set(s.proposalId, { status: s.status, periodStart: s.periodStart.toISOString(), periodEnd: s.periodEnd.toISOString() });

  const hires: StipendHire[] = hireRows.map((h) => ({
    proposalId: h.id,
    status: h.status ?? "",
    employerId: h.employerId,
    company: h.company?.trim() || "Company",
    email: h.email,
    phone: phoneText(h.cc, h.phone),
    candidate: `${h.firstName ?? ""} ${h.lastName ?? ""}`.trim() || "Candidate",
    offer: parseOffer(h.offerDetails, h.currency),
    hiredAt: iso(h.hiredAt),
    timesheet: sheetOf.get(h.id) ?? null,
    fpoc: h.fpoc?.trim() || null,
    sheets: sheetViews(allSheetsOf.get(h.id) ?? []),
    credits: creditsOf.get(h.id) ?? [],
  }));
  const stipendOrders: StipendOrder[] = orders.map((o) => ({ id: o.id, employerId: o.employerId, status: o.status, amountMinor: o.amountMinor, currency: o.currency, raw: o.raw, paidAt: iso(o.paidAt) }));

  const now = new Date();
  return {
    rows: stipendRows(hires, stipendOrders, todayIst(now)),
    today: todayIst(now),
    nowMs: now.getTime(),
    lastNudge: Object.fromEntries(nudges.flatMap((n) => (n.last ? [[n.employerId, new Date(n.last).toISOString()]] : []))),
  };
}
