import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { employerCodeWhere } from "@/lib/admin/finance/employer-promo-load";
import { forbidden, mayWritePromos, PROMO_NOT_FOUND } from "@/lib/admin/finance/employer-promo-write";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/**
 * Switch an employer code off (sketch A's Deactivate). Idempotent: a second call is a no-op and writes no second audit row.
 * Only an Employers code; a college or intern code id answers 404. History stays: redemptions are never touched.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!mayWritePromos(guard.session.permissions)) return forbidden();
  const { id } = await params;
  const p = schema.promoCodes;

  const found = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ code: p.code, isActive: p.isActive, collegeId: p.collegeId })
      .from(p)
      .where(and(eq(p.id, id), employerCodeWhere()))
      .limit(1)
      .for("update");
    if (!row || row.collegeId) return false;
    if (row.isActive) {
      await tx.update(p).set({ isActive: false, updatedAt: new Date() }).where(eq(p.id, id));
      await recordAdminAudit(tx, { adminId: guard.session.uid, action: "promo.update", targetType: "promo_code", targetId: id, meta: { code: row.code, audience: "employer", changes: { isActive: { from: true, to: false } } } }, { strict: true });
    }
    return true;
  });
  if (!found) return NextResponse.json({ error: PROMO_NOT_FOUND }, { status: 404 });
  return NextResponse.json({ ok: true });
}
