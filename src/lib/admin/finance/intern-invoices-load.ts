import { getDb } from "@/lib/db";
import type { FeeRow } from "./candidates";
import { loadCandidateFees } from "./candidates-load";
import { feeDate, invoicedFees, invoiceRowOf, type InvoiceRow } from "./intern-invoices";

/**
 * The Intern Invoices and Reports tabs read the same fee rows: the Candidates fee loader (every activation payment, its
 * route, GST and promo already worked out), cut to the paid ones that carry an invoice (`invoicedFees`), newest first.
 * shortcut: the whole ledger is read and filtered in memory, as the old Intern invoices page did; push the filters into SQL
 * if it passes a few tens of thousands of invoices.
 */
export async function loadInvoicedFees(): Promise<FeeRow[]> {
  const { rows } = await loadCandidateFees({ q: "" }, { offset: 0, perPage: Number.MAX_SAFE_INTEGER });
  return invoicedFees(rows).sort((a, b) => Date.parse(feeDate(b) ?? "") - Date.parse(feeDate(a) ?? ""));
}

/** Those rows with each student's phone (users.phone_number). */
export async function loadInternInvoiceRows(): Promise<InvoiceRow[]> {
  const fees = await loadInvoicedFees();
  const phones = new Map<string, string>();
  const ids = [...new Set(fees.map((f) => f.internId))];
  if (ids.length) {
    const res = await getDb().$client.query(`SELECT id, phone_number FROM users WHERE id = ANY($1::text[])`, [ids]);
    for (const u of res.rows) phones.set(u.id as string, u.phone_number as string);
  }
  return fees.map((f) => invoiceRowOf(f, phones.get(f.internId) || null));
}
