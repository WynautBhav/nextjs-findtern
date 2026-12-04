import { and, eq, not, or, inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { hiredProposalSql } from "@/lib/employer-visibility";
import { buyerFromEmployer } from "@/lib/invoice-buyer";
import { notManualInvoice } from "@/lib/payroll-invoice";
import { getPerHireFeeSetting } from "@/lib/platform-settings";
import { renewalOf } from "@/lib/subscription/renewal";
import { loadSurplusCredits, loadEmployerRefunds } from "@/lib/admin/employer-credits-load";
import { companyMoney } from "@/lib/admin/company-money";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { acceptedUnpaidWhere, realEmployerId, realEmployers, TEST_EMPLOYER_ID } from "@/lib/admin/scope";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import {
  buildCompanyRows,
  companiesSummary,
  companyFacets,
  filterCompanies,
  filterPayments,
  filterProRows,
  filterRefunds,
  filterSurplus,
  paidPaymentRow,
  paymentFacets,
  paymentsSummary,
  pendingPaymentRow,
  proFacets,
  proSummary,
  refundFacets,
  refundSummary,
  surplusFacets,
  surplusSummary,
  type EmployerFilters,
  type PaymentRow,
} from "@/lib/admin/finance/employers";

/**
 * Finance > Employers data, one loader per view (contract VIEWS.employers). Each takes the contract's filters and returns
 * `{ rows, total, summary, facets }`: `rows` is the filtered list, `total` its length, `summary` the tiles over those
 * rows, `facets` the pill counts (each equals the list that pill opens, see employers.ts). Test employers are not
 * customers: they are out of every list and figure, as on the existing screens (lib/admin/scope).
 */

/** The internal "admin" employer and the AI-interview employer: ids to keep out of money. */
async function testEmployerIds(): Promise<Set<string>> {
  const rows = await getDb().select({ id: schema.employers.id }).from(schema.employers).where(not(realEmployers()));
  return new Set([TEST_EMPLOYER_ID, ...rows.map((r) => r.id)]);
}

/** Accepted offers still waiting on payment (the pipeline's, the sidebar badge's and the dashboard's set). */
export async function loadPendingRows(): Promise<PaymentRow[]> {
  const pr = schema.proposals;
  const [feeSetting, rows] = await Promise.all([
    getPerHireFeeSetting(),
    getDb()
      .select({
        id: pr.id,
        employerId: pr.employerId,
        driveId: pr.driveId,
        offerDetails: pr.offerDetails,
        currency: pr.currency,
        updatedAt: pr.updatedAt,
        firstName: schema.users.firstName,
        lastName: schema.users.lastName,
        company: schema.employers.companyName,
        companyEmail: schema.employers.companyEmail,
        gstNumber: schema.employers.gstNumber,
        state: schema.employers.state,
        country: schema.employers.country,
        city: schema.employers.city,
        billingPincode: schema.employers.billingPincode,
      })
      .from(pr)
      .leftJoin(schema.users, eq(schema.users.id, pr.internId))
      .leftJoin(schema.employers, eq(schema.employers.id, pr.employerId))
      .where(and(acceptedUnpaidWhere(), realEmployerId(pr.employerId)))
      .limit(500),
  ]);
  return rows.map((r) =>
    pendingPaymentRow(
      {
        id: r.id,
        employerId: r.employerId ?? "",
        company: r.company || "Unknown employer",
        candidate: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "Candidate",
        driveId: r.driveId,
        offerDetails: r.offerDetails,
        currency: r.currency,
        buyer: buyerFromEmployer({ companyName: r.company, companyEmail: r.companyEmail, gstNumber: r.gstNumber, state: r.state, country: r.country, city: r.city, billingPincode: r.billingPincode }),
        at: r.updatedAt ? r.updatedAt.toISOString() : null,
      },
      feeSetting,
    ),
  );
}

/** Hiring payments: paid (money arrived) and pending (accepted, unpaid), newest first. */
export async function loadEmployerPayments(f: EmployerFilters = {}) {
  const [{ rows: orders, uncounted }, pending] = await Promise.all([loadOrders(), loadPendingRows()]);
  const all = [...orders.filter((o) => !uncounted.has(o.id)).map(paidPaymentRow).filter((r): r is PaymentRow => r !== null), ...pending].sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  const rows = filterPayments(all, f);
  return { rows, total: rows.length, summary: paymentsSummary(rows), facets: paymentFacets(all, f) };
}

/** Timesheet surplus: pending decisions and rolled-over credit not yet used. */
export async function loadEmployerSurplus(f: EmployerFilters = {}) {
  const [credits, test] = await Promise.all([loadSurplusCredits(), testEmployerIds()]);
  const all = credits.filter((c) => !test.has(c.employerId));
  const rows = filterSurplus(all, f);
  return { rows, total: rows.length, summary: surplusSummary(rows), facets: surplusFacets(all, f) };
}

/** Every processed employer refund (newest first), plus per-company totals over the same refunds. */
export async function loadEmployerRefundsView(f: EmployerFilters = {}) {
  const [ledger, test] = await Promise.all([loadEmployerRefunds(), testEmployerIds()]);
  const all = ledger.rows.filter((r) => !test.has(r.employerId));
  const rows = filterRefunds(all, f);
  const byCompany = ledger.byCompany.filter((c) => !test.has(c.employerId) && rows.some((r) => r.employerId === c.employerId));
  return { rows, total: rows.length, summary: { ...refundSummary(rows), byCompany }, facets: refundFacets(all, f) };
}

/** Findtern Pro subscribers and renewals; `status` is active, expiring, renewals or expired. */
export async function loadEmployerPro(f: EmployerFilters = {}, now: Date = new Date()) {
  const [{ rows: subs, enabled }, test] = await Promise.all([loadSubscriptionRows(now), testEmployerIds()]);
  const all = subs.filter((s) => !test.has(s.employerId));
  const rows = filterProRows(all, f, now).map((r) => ({ ...r, renewal: renewalOf(r, now) }));
  return { rows, total: rows.length, summary: { ...proSummary(all, now), enabled }, facets: proFacets(all, f, now) };
}

/** Per company: paid in ₹ and in $, combined ₹, refunds, dues and the currency it pays in. */
export async function loadEmployerCompanies(f: EmployerFilters = {}) {
  const db = getDb();
  const p = schema.employerPayments;
  const [feeSetting, employers, payments, proposals] = await Promise.all([
    getPerHireFeeSetting(),
    db.select({ id: schema.employers.id, name: schema.employers.companyName }).from(schema.employers).where(realEmployers()),
    // A payroll invoice is not a checkout order (it is in Invoices), as in loadOrders.
    db
      .select({ employerId: p.employerId, status: p.status, gateway: p.gateway, amountMinor: p.amountMinor, currency: p.currency, paidAt: p.paidAt, createdAt: p.createdAt, raw: p.raw })
      .from(p)
      .where(and(realEmployerId(p.employerId), notManualInvoice(p.raw))),
    // Accepted or being paid, or any hire: what companyMoney reads for what is still owed (as on Billing > Employer).
    db
      .select({ id: schema.proposals.id, employerId: schema.proposals.employerId, internId: schema.proposals.internId, status: schema.proposals.status, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency, hiredAt: schema.proposals.hiredAt })
      .from(schema.proposals)
      .where(or(inArray(schema.proposals.status, ["accepted", "processing"]), hiredProposalSql())),
  ]);
  const money = companyMoney(employers.map((e) => e.id), proposals, payments, undefined, feeSetting);
  const all = buildCompanyRows({ employers, payments, dues: new Map([...money].map(([id, m]) => [id, m.amountLeft])) });
  const rows = filterCompanies(all, f);
  return { rows, total: rows.length, summary: companiesSummary(rows), facets: companyFacets(all, f) };
}
