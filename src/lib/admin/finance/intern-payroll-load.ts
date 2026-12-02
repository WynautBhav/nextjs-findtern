import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { isPayrollFullTime, parseOffer } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { manualInvoiceFacts, manualInvoiceStatus, type ManualInvoiceRow } from "@/lib/payroll-invoice-view";
import { payrollPeriods } from "@/lib/admin/payroll-view";
import { passThroughMinorOf } from "@/lib/admin/revenue";
import { hiredWhere, isTestEmployer } from "@/lib/admin/scope";
import { proposalOf } from "@/lib/admin/stipend-dues";
import { candidateInrMinor } from "./candidate-money";
import type { PayrollHire } from "./intern-payroll";

/**
 * The Payroll (full time) tab's facts, from the DB: every hired full-time placement on a USD payroll offer of a real
 * company (the same set the Intern dashboard counts as "Payroll hired"), the monthly invoices staff issued for it, the salary
 * paid to the candidate (paid `payroll` payouts) and the oldest approved period still to invoice. Read only; the invoice
 * pages themselves are not rendered here (the Invoices tab does that).
 */
export async function loadPayrollHires(): Promise<PayrollHire[]> {
  const db = getDb();
  const pr = schema.proposals;
  const rows = await db
    .select({ proposal: pr, first: schema.users.firstName, last: schema.users.lastName, internEmail: schema.users.email, companyName: schema.employers.companyName, companyEmail: schema.employers.companyEmail })
    .from(pr)
    .innerJoin(schema.employers, eq(schema.employers.id, pr.employerId))
    .leftJoin(schema.users, eq(schema.users.id, pr.internId))
    .where(and(eq(pr.currency, "USD"), hiredWhere("proposals"), sql`${pr.offerDetails}->'fullTimeOffer' is not null`))
    .orderBy(asc(schema.employers.companyName), asc(pr.hiredAt));
  const placements = rows.filter((r) => !isTestEmployer({ id: r.proposal.employerId, companyEmail: r.companyEmail }) && isPayrollFullTime(parseOffer(r.proposal.offerDetails, r.proposal.currency)));
  if (placements.length === 0) return [];

  const ids = placements.map((r) => r.proposal.id);
  const P = schema.employerPayments;
  const [sheets, invoices, payouts] = await Promise.all([
    db.select().from(schema.timesheets).where(inArray(schema.timesheets.proposalId, ids)),
    db.select().from(P).where(sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`),
    db.select().from(schema.internPayouts).where(and(eq(schema.internPayouts.kind, "payroll"), eq(schema.internPayouts.status, "paid"))),
  ]);

  return placements.map((r) => {
    const id = r.proposal.id;
    const offer = parseOffer(r.proposal.offerDetails, r.proposal.currency);
    const mine = invoices.filter((i) => manualInvoiceFacts(i.raw)?.proposalId === id);
    const toRow = (i: (typeof invoices)[number]): ManualInvoiceRow => ({ id: i.id, invoiceNumber: i.invoiceNumber, status: i.status, createdAt: i.createdAt, paidAt: i.paidAt, amountMinor: i.amountMinor, raw: i.raw });
    const periods = payrollPeriods({
      sheets: sheets.filter((s) => s.proposalId === id).map((s) => ({ id: s.id, status: s.status, entries: s.entries, periodStart: s.periodStart, periodEnd: s.periodEnd })),
      invoices: mine.map(toRow),
      annualCtcMinor: offer.fullTime?.annualCtcMinor ?? null,
      // Only the draft and the invoice's status are read here: no page is rendered.
      toDto: (row) => {
        const facts = manualInvoiceFacts(row.raw);
        return facts
          ? { id: row.id, number: row.invoiceNumber ?? "", status: manualInvoiceStatus(row.status), periodStart: facts.period.start, periodEnd: facts.period.end, totalMinor: row.amountMinor, issuedAt: null, dueOn: facts.dueOn, paidAt: null, wireReference: facts.wireReference, html: "" }
          : null;
      },
    });
    const due = periods.filter((p) => p.draft !== null).at(-1);
    return {
      proposalId: id,
      internId: r.proposal.internId,
      internName: `${r.first ?? ""} ${r.last ?? ""}`.trim() || "Candidate",
      internEmail: r.internEmail ?? null,
      company: r.companyName || "Company",
      annualCtcMinor: offer.fullTime?.annualCtcMinor ?? null,
      invoices: mine.flatMap((i) => {
        const facts = manualInvoiceFacts(i.raw);
        const issued = facts?.issuedAt ?? i.createdAt;
        return facts ? [{ status: manualInvoiceStatus(i.status), periodStart: facts.period.start, periodEnd: facts.period.end, totalMinor: i.amountMinor, passThroughMinor: passThroughMinorOf(i.raw), issuedAt: issued ? issued.toISOString() : null }] : [];
      }),
      salary: payouts.filter((p) => proposalOf(p.raw) === id).map((p) => ({ amountMinor: candidateInrMinor(p.amountMinor, p.currency), paidAt: p.paidAt ? p.paidAt.toISOString() : null })),
      draft: due?.draft ? { start: due.start, end: due.end, lines: due.draft } : null,
    };
  });
}
