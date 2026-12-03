import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { withLock } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { COMPLETION_REFUSED, completeInternship, notifyCompleted } from "@/lib/admin/complete-internship";
import { afterRatingsSaved } from "@/lib/admin/score-live";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { assertProposalActionable } from "@/lib/projects/takedown-guard-server";

/**
 * "Mark internship completed": the employer (or staff) closes a hire once every
 * month's timesheet is approved (+1 score, completion bonus payout). Approving
 * the last timesheet no longer does it by itself. completeInternship holds the
 * rule and makes it once-only; an employer can only complete their own hire.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["employer", "admin"] });
  if (!guard.ok) return guard.response;
  const { session } = guard;

  const [p] = await getDb()
    .select({ employerId: schema.proposals.employerId })
    .from(schema.proposals)
    .where(eq(schema.proposals.id, id))
    .limit(1);
  if (!p) return NextResponse.json({ error: COMPLETION_REFUSED.not_found[0] }, { status: 404 });
  if (session.role !== "admin" && p.employerId !== session.uid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (session.role !== "admin") {
    // A taken-down project is frozen for the employer: completing it (bonus, +1 score) waits until admin restores it.
    const td = await assertProposalActionable(id, session.uid);
    if (!td.ok) return td.response;
  }

  const r = await withLock(`complete:${id}`, (tx) => completeInternship(tx, id, session.uid));
  if (!r.completed) return NextResponse.json({ error: COMPLETION_REFUSED[r.reason][0] }, { status: COMPLETION_REFUSED[r.reason][1] });

  await recordAdminAudit(getDb(), {
    adminId: session.uid,
    action: "intern.completed_by_employer",
    targetType: "intern",
    targetId: r.internId,
    meta: { proposalId: id, approverRole: session.role, bonusMinor: r.amountMinor },
  });
  await afterRatingsSaved(r.internId, r.prev, r.next).catch(() => undefined);
  await notifyCompleted(id, r);
  return NextResponse.json({ ok: true });
}
