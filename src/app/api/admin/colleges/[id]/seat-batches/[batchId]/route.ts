import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { rowSnapshot } from "@/lib/admin/audit-snapshots";
import { allows } from "@/lib/admin/permissions";
import { markSeatBatchPaid, voidSeatBatch } from "@/lib/college/seat-batch-db";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

type Ctx = { params: Promise<{ id: string; batchId: string }> };

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("paid"), method: z.enum(["bank", "upi", "cheque"]), referenceId: z.string().trim().min(1).max(64) }),
  z.object({ action: z.literal("void") }),
]);

/** Mark a seat batch paid (raises the TPO code's cap once, issues the invoice number) or void a pending one. */
export async function PATCH(req: Request, ctx: Ctx) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  if (!allows(g.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose bank, UPI or cheque and enter a reference (1 to 64 characters)." }, { status: 400 });
  const body = parsed.data;
  const { id, batchId } = await ctx.params;
  const db = getDb();
  const B = schema.collegeSeatBatches;
  const mine = and(eq(B.id, batchId), eq(B.collegeId, id));

  const conflict = async () => {
    const [b] = await db.select({ status: B.status }).from(B).where(mine).limit(1);
    return b
      ? NextResponse.json({ error: `This batch is already ${b.status}.` }, { status: 409 })
      : NextResponse.json({ error: "Not found" }, { status: 404 });
  };

  if (body.action === "void") {
    const row = await voidSeatBatch(id, batchId);
    if (!row) return conflict();
    await recordAdminAudit(db, { adminId: g.session.uid, action: "college.seat_batch_void", targetType: "college", targetId: id, meta: { batchId, seats: row.seats, items: [rowSnapshot(row, ["seats"])] } });
    return NextResponse.json({ ok: true });
  }

  const out = await markSeatBatchPaid({ collegeId: id, batchId, method: body.method, referenceId: body.referenceId, adminId: g.session.uid });
  if (!out) return conflict();
  return NextResponse.json({ ok: true, cap: out.cap }); // cap null: a drive-order batch (no cap, no seat-code mail)
}
