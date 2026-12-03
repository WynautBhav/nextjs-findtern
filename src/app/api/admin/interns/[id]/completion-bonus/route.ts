import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { getDb } from "@/lib/db";
import { withLock } from "@/lib/advisory-lock";
import { COMPLETION_REFUSED, completeInternship, notifyCompleted } from "@/lib/admin/complete-internship";
import { afterRatingsSaved } from "@/lib/admin/score-live";
import { requireMutation } from "@/lib/guards-mutation";

const bodySchema = z.object({ proposalId: z.string().min(1).max(80) });

/**
 * Manual "mark completed": same function as the employer's "Mark internship completed", so it
 * is gated on every month being approved and can never grant twice.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { proposalId } = parsed.data;

  const r = await withLock(`complete:${proposalId}`, (tx) => completeInternship(tx, proposalId, guard.session.uid, id));
  if (!r.completed) return NextResponse.json({ error: COMPLETION_REFUSED[r.reason][0] }, { status: COMPLETION_REFUSED[r.reason][1] });

  await recordAdminAudit(getDb(), { adminId: guard.session.uid, action: "intern.marked_completed", targetType: "intern", targetId: id, meta: { proposalId, bonusMinor: r.amountMinor } });
  await afterRatingsSaved(id, r.prev, r.next);
  await notifyCompleted(proposalId, r);
  return NextResponse.json({ ok: true, findternScore: r.next.findternScore ?? null, bonusMinor: r.amountMinor });
}
