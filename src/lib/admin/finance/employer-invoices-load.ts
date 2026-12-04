import { inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { loadInvoiceHires } from "@/lib/employer-invoice-hires";
import { isPpoOffer } from "@/lib/admin/dashboard-board-pure";
import { loadPendingRows } from "@/lib/admin/finance/employers-load";
import { invoiceCategory, paidInvoiceRow, pendingInvoiceRow, type EmployerInvoiceRow, type InvoiceContact } from "@/lib/admin/finance/employer-invoices";
import { parseOffer } from "@/lib/offer";

/**
 * Billing › Employers › Invoices rows: the same set as the Payments tab (real employers, no payroll manual invoices; test
 * employers dropped by `uncounted`, orders whose money arrived, plus accepted offers still unpaid), with Findtern Pro
 * orders added. Orders come from `loadOrders` and pending offers from the Payments tab's own `loadPendingRows`; the
 * extra queries only read what those rows lack: each paid order's notes (for the category), the hires' offers, and the
 * employers' contact details. Newest first.
 */
export async function loadEmployerInvoices(): Promise<EmployerInvoiceRow[]> {
  const db = getDb();
  const [{ rows: orders, uncounted }, pending] = await Promise.all([loadOrders(), loadPendingRows()]);
  const paid = orders.filter((o) => !uncounted.has(o.id) && o.paidState === "Paid");

  const orderIds = paid.map((o) => o.id);
  const pendingIds = pending.map((p) => p.id);
  const employerIds = [...new Set([...paid.map((o) => o.partyId), ...pending.map((p) => p.employerId)].filter(Boolean))];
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
  const hires = await loadInvoiceHires(db, raws);
  const rawOf = new Map(raws.map((r) => [r.id, r.raw]));
  const offerOf = new Map(offers.map((o) => [o.id, o]));
  // The point of contact is the primary contact (Company 360 reads it the same way), else the account's name.
  const contacts = new Map<string, InvoiceContact>(
    employers.map((e) => [e.id, { fpoc: e.contact?.trim() || e.name?.trim() || "", email: e.email, phone: e.phone ? `${e.countryCode ?? ""} ${e.phone}`.trim() : "" }]),
  );
  const none: InvoiceContact = { fpoc: "", email: "", phone: "" };

  const rows = [
    ...paid.map((o) => paidInvoiceRow(o, invoiceCategory({ raw: rawOf.get(o.id), hires }), contacts.get(o.partyId) ?? none)),
    ...pending.map((p) => {
      const offer = offerOf.get(p.id);
      const fullTime = offer ? parseOffer(offer.offerDetails as never, offer.currency as never).fullTime !== null : false;
      return pendingInvoiceRow(p, offer ? isPpoOffer(offer.offerDetails, fullTime) : false, contacts.get(p.employerId) ?? none);
    }),
  ];
  return rows.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
}
