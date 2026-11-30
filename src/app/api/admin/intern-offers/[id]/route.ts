import { NextResponse } from "next/server";

import { getSession } from "@/lib/auth";
import { offersResponse } from "@/lib/admin/offers-response";
import { loadInternOffers } from "@/lib/admin/project-offers";
import { hasAnyPermission } from "@/lib/security/guards";

export const runtime = "nodejs";

/** Read only: every offer sent to one candidate, for the Pipeline's By candidate pop-up. interns:read (see offersResponse). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!hasAnyPermission(session, ["interns:read"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return offersResponse(req, params, session.uid, {
    log: "intern-offers",
    load: (id) => loadInternOffers(id),
    action: "export.intern_offers",
    targetType: "intern",
    csvName: (rows) => rows[0]?.candidate ?? "candidate",
  });
}
