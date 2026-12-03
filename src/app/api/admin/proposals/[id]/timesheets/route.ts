import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { sheetViews } from "@/lib/admin/finance/stipend-sheets";
import { hasAnyPermission } from "@/lib/security/guards";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One internship's timesheets, every period with its days, for the earnings ledger's drawer. Staff with interns:read. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!hasAnyPermission(session, ["interns:read"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { id } = await params;
  if (!/^[\w-]{1,64}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const rows = await getDb()
    .select({ id: schema.timesheets.id, periodStart: schema.timesheets.periodStart, periodEnd: schema.timesheets.periodEnd, status: schema.timesheets.status, entries: schema.timesheets.entries })
    .from(schema.timesheets)
    .where(eq(schema.timesheets.proposalId, id));
  return NextResponse.json({ sheets: sheetViews(rows.map((r) => ({ ...r, periodStart: new Date(r.periodStart), periodEnd: new Date(r.periodEnd), status: String(r.status) }))) }, { headers: { "cache-control": "private, no-store" } });
}
