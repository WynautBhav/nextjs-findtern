import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import type { ProjectOfferRow } from "@/lib/admin/project-offers";
import { filterOffers, offersCsv, offersCsvFilename } from "@/lib/admin/project-offers-pure";
import { parsePipelineStatus } from "@/lib/admin/proposal-pipeline";
import { csvText } from "@/components/admin/dashboard/board/table-csv";
import { getDb } from "@/lib/db";

/**
 * The shared GET of the two offers pop-ups (a project's, a candidate's), after the route has checked the admin session and
 * interns:read itself: JSON rows, or with `?format=csv&outcome=<bucket>` the pop-up's CSV from the same rows and filter,
 * audited, fail closed.
 */
export async function offersResponse(
  req: Request,
  params: Promise<{ id: string }>,
  adminId: string,
  o: { log: string; load: (id: string) => Promise<ProjectOfferRow[]>; action: "export.project_offers" | "export.intern_offers"; targetType: "project" | "intern"; csvName: (rows: ProjectOfferRow[]) => string },
) {
  const { id } = await params;
  if (!/^[\w-]{1,64}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const url = new URL(req.url);

  let rows;
  try {
    rows = await o.load(id);
  } catch (err) {
    console.error(`[admin/${o.log}]`, err);
    return NextResponse.json({ error: "Could not load the offers" }, { status: 500 });
  }
  if (url.searchParams.get("format") !== "csv") return NextResponse.json({ rows }, { headers: { "Cache-Control": "private, no-store" } });

  const outcome = parsePipelineStatus(url.searchParams.get("outcome")) || "all";
  const shown = filterOffers(rows, outcome);
  try {
    await recordAdminAudit(getDb(), { adminId, action: o.action, targetType: o.targetType, targetId: id, meta: { rows: shown.length, filters: { outcome } } }, { strict: true });
  } catch (err) {
    console.error(`[admin/${o.log}] audit insert failed`, err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return new Response(csvText(offersCsv(shown)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${offersCsvFilename(o.csvName(rows), outcome)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
