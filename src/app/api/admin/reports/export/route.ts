import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { analyticsRange, loadAnalytics } from "@/lib/admin/analytics-load";
import { flattenParams } from "@/lib/admin/params";
import { allows } from "@/lib/admin/permissions";
import { loadReceivables } from "@/lib/admin/receivables-load";
import { reportSheets } from "@/lib/admin/reports/export-sheets";
import { loadGeography } from "@/lib/admin/reports/interns-load";
import { exportRange, parseReportWindow } from "@/lib/admin/reports/window";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { istDayKey } from "@/lib/admin/revenue";
import { buildXlsxWorkbook, XLSX_MIME } from "@/lib/xlsx";

/**
 * The whole Reports page as one Excel workbook (a sheet per section), for the period the page shows
 * (`?tab=&range=&period=&from=&to=`). A read, so no CSRF. Live role (a demoted admin loses it at once), reports:read,
 * and audited like the other exports: no audit row, no file. Test employers are left out, as on screen.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!allows(session.permissions, ["reports:read"])) return new NextResponse("Your role doesn't include this export. Ask a super admin for access.", { status: 403 });

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const range = exportRange(params, analyticsRange);
  const [a, money, cities] = await Promise.all([loadAnalytics(range), loadReceivables(range, { receivables: "both", payables: "both" }), loadGeography()]);
  const sheets = reportSheets({ periodLabel: params.tab || params.range ? parseReportWindow(params).label : "Last 18 months", a, money, cities });

  try {
    await recordAdminAudit(
      getDb(),
      { adminId: session.uid, action: "export.report", targetType: "report", targetId: null, meta: { sheets: sheets.length, rows: sheets.reduce((s, x) => s + Math.max(0, x.rows.length - 1), 0), filters: params } },
      { strict: true },
    );
  } catch (err) {
    console.error("[admin/reports/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }

  return new Response(new Uint8Array(buildXlsxWorkbook(sheets)), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="findtern-reports-${istDayKey(new Date())}.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
