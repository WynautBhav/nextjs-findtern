import { and, eq, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { withLock } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { isManualPayout, istHm, manualPayoutPatch, paidOnProblem, updateSchema } from "@/lib/admin/billing/stipend";
import { istDayKey } from "@/lib/admin/revenue";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/**
 * Edit a stipend that was logged by hand. Only rows marked `raw.source = manual_log` and still paid: a bank-run payout is
 * changed through the Payouts page, never here. The candidate cannot be changed (delete is not offered: a wrong entry is
 * corrected, so the trail stays). The candidate's Stipend page reads the same row, so the edit shows there at once.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const body = parsed.data;
  // A new bank reference also takes the create route's lock (stipend-log:{intern}:{ref}), so an edit and a new log
  // with the same reference cannot both pass the duplicate check.
  let refLock: string | null = null;
  if (body.referenceId !== undefined) {
    const [owner] = await getDb().select({ internId: schema.internPayouts.internId }).from(schema.internPayouts).where(eq(schema.internPayouts.id, id)).limit(1);
    if (owner) refLock = `stipend-log:${owner.internId}:${body.referenceId.toLowerCase()}`;
  }
  const result = await withLock(refLock ?? `stipend-edit:${id}`, async (tx) => {
    const [row] = await tx.select().from(schema.internPayouts).where(eq(schema.internPayouts.id, id)).limit(1);
    if (!row) return { error: "Entry not found", status: 404 } as const;
    if (!isManualPayout(row.raw) || row.status !== "paid") return { error: "Only a stipend logged by hand can be edited here", status: 409 } as const;
    if (body.referenceId !== undefined) {
      const [dup] = await tx
        .select({ id: schema.internPayouts.id })
        .from(schema.internPayouts)
        .where(and(eq(schema.internPayouts.internId, row.internId), ne(schema.internPayouts.id, id), sql`lower(${schema.internPayouts.referenceId}) = ${body.referenceId.toLowerCase()}`))
        .limit(1);
      if (dup) return { error: "This bank reference is already recorded for this candidate", status: 409 } as const;
    }
    if ((body.paidOn !== undefined || body.paidTime !== undefined) && row.paidAt) {
      const late = paidOnProblem(body.paidOn ?? istDayKey(row.paidAt) ?? "", new Date(), body.paidTime ?? istHm(row.paidAt));
      if (late) return { error: late, status: 400 } as const;
    }
    const { set, changed } = manualPayoutPatch(row, body);
    if (Object.keys(changed).length === 0) return { ok: true, changed } as const;
    await tx.update(schema.internPayouts).set({ ...set, updatedAt: new Date() }).where(eq(schema.internPayouts.id, id));
    await recordAdminAudit(tx, { adminId: guard.session.uid, action: "payout.manual_update", targetType: "payout", targetId: id, meta: { internId: row.internId, changed } }, { strict: true });
    return { ok: true, changed } as const;
  });

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, changed: Object.keys(result.changed) });
}
