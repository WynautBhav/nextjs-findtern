import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { filterHires } from "@/lib/admin/analytics";
import { analyticsRange, loadAnalytics } from "@/lib/admin/analytics-load";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { flattenParams } from "@/lib/admin/params";
import { allows } from "@/lib/admin/permissions";
import { hiredCsvColumns, parseHireFilter } from "@/lib/admin/reports/hired";
import { exportRange } from "@/lib/admin/reports/window";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

/**
 * The Hired interns table as CSV, for the same period and filters the page shows (`?tab=interns&range=&hired=&hiredFrom=&hiredTo=&hq=&hcollege=`).
 * A read, so no CSRF. Live role (a demoted admin loses it at once), reports:read, and audited: no audit row, no file.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!allows(session.permissions, ["reports:read"])) return new NextResponse("Your role doesn't include this export. Ask a super admin for access.", { status: 403 });

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const filter = parseHireFilter(params);
  const a = await loadAnalytics(exportRange(params, analyticsRange));
  const rows = filterHires(a.hiredList, filter);

  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.hired", targetType: "proposal", targetId: null, meta: { source: "reports", rows: rows.length, filters: params } }, { strict: true });
  } catch (err) {
    console.error("[admin/reports/hired] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, hiredCsvColumns), csvFilename("findtern-hired-interns"));
}
