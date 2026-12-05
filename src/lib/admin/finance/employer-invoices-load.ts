import { and, eq, inArray, ne, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { loadInvoiceHires } from "@/lib/employer-invoice-hires";
import { isPpoOffer } from "@/lib/admin/dashboard-board-pure";
import { loadPendingRows } from "@/lib/admin/finance/employers-load";
import { realEmployers } from "@/lib/admin/scope";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { invoiceCategory, invoiceCycle, paidInvoiceRow, payrollInvoiceRow, pendingCycle, pendingInvoiceRow, type EmployerInvoiceRow, type InvoiceContact } from "@/lib/admin/finance/employer-invoices";
import { settledOrders } from "@/lib/refund-accounting";
import { parseOffer } from "@/lib/offer";

/**
 * Billing › Employers › Invoices rows: the same set as the Payments tab (real employers, no payroll manual invoices; test
 * employers dropped by `uncounted`, orders whose money arrived, plus accepted offers still unpaid), with Findtern Pro
 * orders added. Orders come from `loadOrders` and pending offers from the Payments tab's own `loadPendingRows`; the
 * extra queries only read what those rows lack: each paid order's notes (for the category), the hires' offers, and the
 * employers' contact details. Payroll manual invoices (owner, 5 Dec 2026: "so i have all the data") are added as their
 * own "Payroll" category, paid or awaiting payment, void ones left out. Newest first.
 */
export async function loadEmployerInvoices(): Promise<EmployerInvoiceRow[]> {
  const db = getDb();
  const [{ rows: orders, uncounted }, pending] = await Promise.all([loadOrders(), loadPendingRows()]);
  const paid = orders.filter((o) => !uncounted.has(o.id) && o.paidState === "Paid");
  const P = schema.employerPayments;
  const payroll = await db
    .select({ id: P.id, employerId: P.employerId, company: schema.employers.companyName, status: P.status, amountMinor: P.amountMinor, currency: P.currency, invoiceNumber: P.invoiceNumber, paidAt: P.paidAt, raw: P.raw })
    .from(P)
    .innerJoin(schema.employers, eq(schema.employers.id, P.employerId))
    .where(and(sql`${P.raw}->>'kind' = ${MANUAL_INVOICE_KIND}`, sql`${P.raw}->>'invoiceType' in ('payroll', 'payroll_engagement')`, ne(P.status, "void"), realEmployers()));

  const orderIds = paid.map((o) => o.id);
  const pendingIds = pending.map((p) => p.id);
  const employerIds = [...new Set([...paid.map((o) => o.partyId), ...pending.map((p) => p.employerId), ...payroll.map((p) => p.employerId)].filter(Boolean))];
  const [raws, offers, employers] = await Promise.all([
    orderIds.length ? db.select({ id: schema.employerPayments.id, raw: schema.employerPayments.raw }).from(schema.employerPayments).where(inArray(schema.employerPayments.id, orderIds)) : [],
    pendingIds.length ? db.select({ id: schema.proposals.id, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency }).from(schema.proposals).where(inArray(schema.proposals.id, pendingIds)) : [],
    employerIds.length
      ? db
          .select({ id: schema.employers.id, name: schema.employers.name, contact: schema.employers.primaryContactName, email: schema.employers.companyEmail, countryCode: schema.employers.countryCode, phone: schema.employers.phoneNumber })
          .from(schema.employers)
          .where(inArray(schema.employers.id, employerIds))
      : [],
  ]);
  // Every order of these companies (as on Stipend), for which month each payment was for.
  const [hires, companyOrders] = await Promise.all([
    loadInvoiceHires(db, raws),
    employerIds.length ? db.select({ id: P.id, employerId: P.employerId, status: P.status, raw: P.raw, paidAt: P.paidAt }).from(P).where(inArray(P.employerId, employerIds)) : [],
  ]);
  const ordersOf = new Map<string, typeof companyOrders>();
  for (const o of companyOrders) ordersOf.set(o.employerId, [...(ordersOf.get(o.employerId) ?? []), o]);
  const settledOf = new Map([...ordersOf].map(([k, v]) => [k, settledOrders(v)]));
  const rawOf = new Map(raws.map((r) => [r.id, r.raw]));
  const offerOf = new Map(offers.map((o) => [o.id, o]));
  // The point of contact is the primary contact (Company 360 reads it the same way), else the account's name.
  const contacts = new Map<string, InvoiceContact>(
    employers.map((e) => [e.id, { fpoc: e.contact?.trim() || e.name?.trim() || "", email: e.email, phone: e.phone ? `${e.countryCode ?? ""} ${e.phone}`.trim() : "" }]),
  );
  const none: InvoiceContact = { fpoc: "", email: "", phone: "" };

  const rows = [
    ...paid.map((o) => {
      const raw = rawOf.get(o.id);
      const cycle = invoiceCycle({ id: o.id, status: "paid", raw }, hires, settledOf.get(o.partyId) ?? []);
      return paidInvoiceRow(o, invoiceCategory({ raw, hires }), contacts.get(o.partyId) ?? none, cycle);
    }),
    ...pending.map((p) => {
      const offer = offerOf.get(p.id);
      const fullTime = offer ? parseOffer(offer.offerDetails as never, offer.currency as never).fullTime !== null : false;
      const parsed = offer ? parseOffer(offer.offerDetails as never, offer.currency as never) : null;
      return pendingInvoiceRow(p, offer ? isPpoOffer(offer.offerDetails, fullTime) : false, contacts.get(p.employerId) ?? none, pendingCycle(parsed));
    }),
    ...payroll.map((p) => payrollInvoiceRow({ ...p, company: p.company || "Unknown employer" }, contacts.get(p.employerId) ?? none)),
  ];
  return rows.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
}
