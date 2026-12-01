import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { DOCUMENT_COLUMNS, documentAccess, parseDocumentFilters } from "@/lib/admin/finance/documents";
import { listFinanceDocuments } from "@/lib/admin/finance/documents-load";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

const MAX_ROWS = 10_000;

/**
 * CSV of the Invoices & billing list with exactly the filters on screen (same columns as the list). A read, so no CSRF;
 * the session and the money-read permission are checked here, and the export is audited (no audit row, no file).
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const filters = parseDocumentFilters(params);
  const rows = await listFinanceDocuments(filters);
  if (rows.length > MAX_ROWS) return NextResponse.json({ error: `More than ${MAX_ROWS} documents match. Narrow the filters (dates, type) and export again.` }, { status: 413 });
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.finance_documents", targetType: "document", meta: { rows: rows.length, filters } }, { strict: true });
  } catch (err) {
    console.error("[admin/finance/documents/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, DOCUMENT_COLUMNS), csvFilename("finance-documents"));
}
