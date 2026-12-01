import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { withLock } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { completeInternship, notifyCompleted } from "@/lib/admin/complete-internship";
import { afterRatingsSaved } from "@/lib/admin/score-live";
import { getDb, schema } from "@/lib/db";
import { reconcileApprovedSheet } from "@/lib/employer-credit-server";
import { unfilledDays } from "@/lib/employer-timesheets";
import { requireMutation } from "@/lib/guards-mutation";
import { assertTimesheetActionable } from "@/lib/projects/takedown-guard-server";
import { notify } from "@/lib/notify";
import { periodDays } from "@/lib/timesheet-days";

const bodySchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  /** Required to reject; optional note on approve (legacy managerNote, EMH-24). */
  reason: z.string().max(1000).optional(),
});

/**
 * Employer approves or rejects a submitted timesheet.
 *
 * Only the employer on the proposal may do this - not the intern who wrote it,
 * and not the other party on an unrelated proposal. A rejection requires a
 * reason, because a bare "rejected" gives the intern nothing to act on.
 *
 * Approval needs every day of the period to carry a status (QA-005): the
 * intern's submit route enforces the same rule, but a legacy row or a
 * hand-made request can still arrive with empty days, and an approved sheet
 * is locked for billing and the stipend. Sending it back is always allowed.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["employer", "admin"] });
  if (!guard.ok) return guard.response;
  const { session } = guard;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid decision" }, { status: 400 });
  }

  const { decision, reason } = parsed.data;
  if (decision === "rejected" && !reason?.trim()) {
    return NextResponse.json(
      { error: "A rejection needs a reason" },
      { status: 400 },
    );
  }

  const { id } = await ctx.params;
  const db = getDb();

  const [sheet] = await db
    .select()
    .from(schema.timesheets)
    .where(eq(schema.timesheets.id, id))
    .limit(1);

  if (!sheet) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (session.role !== "admin" && sheet.employerId !== session.uid) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (session.role !== "admin") {
    const td = await assertTimesheetActionable(id, session.uid);
    if (!td.ok) return td.response;
  }

  if (sheet.status !== "submitted") {
    return NextResponse.json(
      { error: `Timesheet is already ${sheet.status}` },
      { status: 409 },
    );
  }

  if (decision === "approved" && sheet.periodStart && sheet.periodEnd) {
    const missing = unfilledDays(periodDays(sheet.periodStart, sheet.periodEnd), sheet.entries);
    if (missing.length > 0) {
      return NextResponse.json(
        {
          error: `${missing.length} day${missing.length === 1 ? " has" : "s have"} no status yet. Set each day, or send the sheet back for the intern to fill in, before approving.`,
          missingDates: missing.slice(0, 62),
        },
        { status: 409 },
      );
    }
  }

  const now = new Date();
  // One transaction: the final approval also completes the hire (+1 score, bonus payout).
  const { updated, completion } = await withLock(`complete:${sheet.proposalId}`, async (tx) => {
    const [row] = await tx
      .update(schema.timesheets)
      .set({
        status: decision,
        approvedAt: decision === "approved" ? now : null,
        rejectedAt: decision === "rejected" ? now : null,
        managerNote: reason?.trim() || null,
        updatedAt: now,
      })
      // Guarded on the status read above: two decisions racing on the same
      // sheet must not both win (and both notify).
      .where(and(eq(schema.timesheets.id, id), eq(schema.timesheets.status, "submitted")))
      .returning();
    const done = row && decision === "approved" ? await completeInternship(tx, sheet.proposalId, session.uid) : null;
    return { updated: row, completion: done };
  });
  if (!updated) {
    return NextResponse.json({ error: "Timesheet was already decided" }, { status: 409 });
  }
  if (session.role === "admin") {
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const period = sheet.periodStart && sheet.periodEnd ? `${day(sheet.periodStart)} to ${day(sheet.periodEnd)}` : undefined;
    await recordAdminAudit(db, {
      adminId: session.uid,
      action: "timesheet.decide",
      targetType: "intern",
      targetId: sheet.internId,
      meta: { timesheetId: id, proposalId: sheet.proposalId, employerId: sheet.employerId, decision, ...(period ? { period } : {}), ...(reason?.trim() ? { note: reason.trim() } : {}) },
    });
  }
  if (completion?.completed) {
    // Who tripped the automatic completion (the approving employer or admin), so the bonus and score change have an author.
    await recordAdminAudit(db, {
      adminId: session.uid,
      action: "intern.completed_auto",
      targetType: "intern",
      targetId: sheet.internId,
      meta: { proposalId: sheet.proposalId, timesheetId: id, approverRole: session.role, bonusMinor: completion.amountMinor },
    });
    await afterRatingsSaved(sheet.internId, completion.prev, completion.next).catch(() => undefined);
    await notifyCompleted(sheet.proposalId, completion);
  }

  // A paid month approved with fewer hours than paid for leaves a surplus for admin to roll over or refund (owner, 1 Dec). Never throws.
  if (decision === "approved") await reconcileApprovedSheet(id);

  // Legacy's types and dedupe keys (routes.ts:14069, 14124), so a double
  // click or the other app can't notify twice. A rejection after a
  // resubmission is a new event, so its key carries the decision time.
  await notify({
    to: { type: "intern", id: sheet.internId },
    type: `timesheet_${decision}`,
    title: decision === "approved" ? "Timesheet approved" : "Timesheet needs changes",
    message:
      decision === "approved"
        ? `Your timesheet has been approved by the company.${reason?.trim() ? ` Note: ${reason.trim()}` : ""}`
        : `Your timesheet was rejected: ${reason}`,
    data: { timesheetId: id },
    dedupeKey: decision === "approved" ? `timesheet_approved:${id}` : `timesheet_rejected:${id}:${now.getTime()}`,
  });

  return NextResponse.json({ timesheet: updated });
}
