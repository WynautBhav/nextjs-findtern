import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { documentAccess } from "@/lib/admin/finance/documents";
import { PAYMENT_CSV_COLUMNS, parsePaymentFilters, paymentsView } from "@/lib/admin/finance/intern-payments";
import { loadPaymentsData } from "@/lib/admin/finance/intern-payments-load";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

const MAX_ROWS = 10_000;

/**
 * CSV of Payments to candidates: the filtered list (not one page) with exactly the on-screen columns. A read, so no CSRF;
 * the session and the money-read permission (the `/api/admin/finance` rule) are checked here, and the export is audited
 * (no audit row, no file).
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const url = new URL(req.url);
  const refused = documentAccess(session, url.pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const filters = parsePaymentFilters(flattenParams(Object.fromEntries(url.searchParams.entries())));
  const { rows } = paymentsView(await loadPaymentsData(), filters);
  if (rows.length > MAX_ROWS) return NextResponse.json({ error: `More than ${MAX_ROWS} candidates match. Narrow the search or the type and export again.` }, { status: 413 });
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.payouts", targetType: "payment", meta: { view: "intern_payments", rows: rows.length, filters } }, { strict: true });
  } catch (err) {
    console.error("[admin/finance/intern/payments/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, PAYMENT_CSV_COLUMNS), csvFilename("intern-payments"));
}
