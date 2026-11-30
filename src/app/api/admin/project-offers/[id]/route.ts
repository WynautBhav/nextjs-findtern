import { NextResponse } from "next/server";

import { getSession } from "@/lib/auth";
import { offersResponse } from "@/lib/admin/offers-response";
import { loadProjectOffers } from "@/lib/admin/project-offers";
import { hasAnyPermission } from "@/lib/security/guards";

export const runtime = "nodejs";

/**
 * Read only: the offers sent on one project, for the Projects page's pop-up. They carry the interns' names, contacts and
 * pay, so interns:read (see offersResponse for the checks, the CSV and its audit).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!hasAnyPermission(session, ["interns:read"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return offersResponse(req, params, session.uid, {
    log: "project-offers",
    load: (id) => loadProjectOffers(id),
    action: "export.project_offers",
    targetType: "project",
    csvName: (rows) => rows[0]?.drawer.project ?? "",
  });
}
