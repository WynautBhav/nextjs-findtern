import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { documentAccess } from "@/lib/admin/finance/documents";
import { filterInvoices, invoiceCsvColumns, parseInvoiceCols, parseInvoiceFilters, sortInvoices } from "@/lib/admin/finance/intern-invoices";
import { loadInternInvoiceRows } from "@/lib/admin/finance/intern-invoices-load";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

const MAX_ROWS = 10_000;

/**
 * CSV of the Intern invoices list: the rows and the columns on screen (same filters, same `cols`). It carries students'
 * emails and phones, so it is a read that is audited (no audit row, no file); admin with transactions:read only.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const filters = parseInvoiceFilters(params);
  const cols = parseInvoiceCols(params.cols);
  const rows = sortInvoices(filterInvoices(await loadInternInvoiceRows(), filters), params);
  if (rows.length > MAX_ROWS) return NextResponse.json({ error: `More than ${MAX_ROWS} invoices match. Narrow the filters (dates, promo) and export again.` }, { status: 413 });
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.intern_billing", targetType: "intern_invoices", meta: { list: "invoices", rows: rows.length, filters, cols } }, { strict: true });
  } catch (err) {
    console.error("[admin/finance/intern/invoices/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, invoiceCsvColumns(cols)), csvFilename("intern-invoices"));
}
