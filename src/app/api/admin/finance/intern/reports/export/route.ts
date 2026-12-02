import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { documentAccess } from "@/lib/admin/finance/documents";
import { internReport, reportCsvColumns, reportRange } from "@/lib/admin/finance/intern-reports";
import { loadInternReportInput } from "@/lib/admin/finance/intern-reports-load";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

/**
 * CSV of the Intern money report: the month table and its Total row for the range on screen. Admin with transactions:read
 * only; audited like the other finance exports.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const range = reportRange(params, new Date());
  const { rows, total } = internReport(await loadInternReportInput(), range);
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.intern_billing", targetType: "intern_report", meta: { list: "report", rows: rows.length, filters: { from: range.from, to: range.to } } }, { strict: true });
  } catch (err) {
    console.error("[admin/finance/intern/reports/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv([...rows, total], reportCsvColumns()), csvFilename("intern-report"));
}
