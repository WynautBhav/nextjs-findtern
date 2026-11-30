import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { forgetAccountStatus } from "@/lib/account-status";
import { recordAdminAudit } from "@/lib/admin/audit";
import { rowSnapshot } from "@/lib/admin/audit-snapshots";
import { getDb, schema } from "@/lib/db";
import { isForeignKeyViolation } from "@/lib/db/integrity";
import { requireMutation } from "@/lib/guards-mutation";
import { revalidatePublicRoles } from "@/lib/projects/revalidate-public";
import { notify } from "@/lib/notify";
import { sendAccountNotice, shouldNotify, type NoticeResult } from "@/lib/account-notices";

const bodySchema = z
  .object({
    isActive: z.boolean().optional(),
    // Legacy values only: none / applied / approved. "rejected" (an older
    // client's "Decline") is stored as "none", like legacy's Remove FTE (ADP-03).
    internationalFteStatus: z
      .enum(["none", "applied", "approved", "rejected"])
      .transform((v) => (v === "rejected" ? "none" : v))
      .optional(),
  })
  .refine((b) => b.isActive !== undefined || b.internationalFteStatus !== undefined, "Nothing to change");

/** Activate / deactivate an employer, or set their International FTE status (approve, revoke). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const b = parsed.data;
  const db = getDb();
  const [before] = await db
    .select({ fte: schema.employers.internationalFteStatus, wasActive: schema.employers.isActive, companyName: schema.employers.companyName, contactName: schema.employers.name, companyEmail: schema.employers.companyEmail })
    .from(schema.employers)
    .where(eq(schema.employers.id, id))
    .limit(1);
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const updated = await db
    .update(schema.employers)
    .set({
      ...(b.isActive !== undefined ? { isActive: b.isActive } : {}),
      ...(b.internationalFteStatus
        ? {
            internationalFteStatus: b.internationalFteStatus,
            // Same timestamps legacy writes (routes.ts 10430-10445).
            ...(b.internationalFteStatus === "approved" ? { internationalFteApprovedAt: new Date() } : {}),
            ...(b.internationalFteStatus === "applied" ? { internationalFteAppliedAt: new Date(), internationalFteApprovedAt: null } : {}),
            ...(b.internationalFteStatus === "none" ? { internationalFteAppliedAt: null, internationalFteApprovedAt: null } : {}),
          }
        : {}),
    })
    .where(eq(schema.employers.id, id))
    .returning({ id: schema.employers.id });
  if (updated.length === 0) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (b.isActive !== undefined) forgetAccountStatus("employer", id);
  // Mail the company only when the flag really flipped; after the write, and a mail problem can never undo or skip it.
  let notice: NoticeResult | null = null;
  if (b.isActive !== undefined && shouldNotify(Boolean(before.wasActive), b.isActive)) {
    notice = await sendAccountNotice({ kind: "employer", active: b.isActive, name: before.companyName, to: [{ email: before.companyEmail, name: before.contactName }] });
  }
  await recordAdminAudit(db, {
    adminId: guard.session.uid,
    action: "company.update",
    targetType: "employer",
    targetId: id,
    meta: { ...(b.isActive !== undefined ? { isActive: b.isActive, wasActive: Boolean(before.wasActive) } : {}), ...(notice ? { notice } : {}), ...(b.internationalFteStatus ? { internationalFteStatus: { from: String(before.fte ?? "none"), to: b.internationalFteStatus } } : {}) },
  });
  const was = String(before.fte ?? "none");
  const now = b.internationalFteStatus;
  if (now === "approved" && was !== "approved") {
    await notify({
      to: { type: "employer", id },
      type: "international_fte_approved",
      title: "International FTE approved",
      message: "You can now send full-time offers in USD.",
    });
  } else if (now === "none" && was === "applied") {
    // Declining a request: the status goes back to none so they can apply again.
    await notify({
      to: { type: "employer", id },
      type: "international_fte_rejected",
      title: "International FTE declined",
      message: "Your International FTE request wasn't approved. Contact us for details.",
    });
  }
  return NextResponse.json({ ok: true, emailed: notice?.emailed ?? false, emailFailed: notice?.emailFailed ?? false });
}

/** Delete an employer that never sent a proposal or paid; otherwise deactivate instead. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;

  const db = getDb();
  const [[proposal], [payment], [interview]] = await Promise.all([
    db.select({ id: schema.proposals.id }).from(schema.proposals).where(eq(schema.proposals.employerId, id)).limit(1),
    db.select({ id: schema.employerPayments.id }).from(schema.employerPayments).where(eq(schema.employerPayments.employerId, id)).limit(1),
    db.select({ id: schema.interviews.id }).from(schema.interviews).where(eq(schema.interviews.employerId, id)).limit(1),
  ]);
  if (proposal || payment || interview) {
    return NextResponse.json(
      { error: "This employer has proposals, interviews or payments on record. Deactivate them instead." },
      { status: 409 },
    );
  }
  // Named columns only: the row also holds the password hash and bank details, which never go to the log.
  const E = schema.employers;
  const [employer] = await db.select({ email: E.companyEmail, companyName: E.companyName, contactName: E.name, phone: E.phoneNumber, city: E.city, state: E.state, createdAt: E.createdAt }).from(E).where(eq(E.id, id)).limit(1);
  if (!employer) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // One transaction, and nothing left behind that still points at the
  // account: reset links, sign-up codes, Google tokens, saved searches,
  // profile views and their notifications.
  const subjects = [id, employer.email.toLowerCase()];
  try {
    await db.transaction(async (tx) => {
      await tx.delete(schema.employerCartItems).where(eq(schema.employerCartItems.employerId, id));
      await tx.delete(schema.projects).where(eq(schema.projects.employerId, id));
      await tx.delete(schema.passwordResetTokens).where(and(eq(schema.passwordResetTokens.subjectType, "employer"), inArray(schema.passwordResetTokens.subjectId, subjects)));
      await tx.delete(schema.emailOtps).where(and(eq(schema.emailOtps.subjectType, "employer"), inArray(schema.emailOtps.subjectId, subjects)));
      await tx.delete(schema.employerGoogleTokens).where(eq(schema.employerGoogleTokens.employerId, id));
      await tx.delete(schema.employerSavedSearches).where(eq(schema.employerSavedSearches.employerId, id));
      await tx.delete(schema.profileViews).where(eq(schema.profileViews.employerId, id));
      await tx.delete(schema.notifications).where(and(eq(schema.notifications.recipientType, "employer"), eq(schema.notifications.recipientId, id)));
      await tx.delete(schema.employers).where(eq(schema.employers.id, id));
    });
  } catch (e) {
    // Campus drives, messages or other records still point at this employer (foreign keys, migration 0061).
    if (isForeignKeyViolation(e)) return NextResponse.json({ error: "This employer has campus drive or message history on record. Deactivate them instead." }, { status: 409 });
    throw e;
  }
  forgetAccountStatus("employer", id);
  revalidatePublicRoles(); // its projects were deleted with it
  await recordAdminAudit(db, { adminId: guard.session.uid, action: "company.delete", targetType: "employer", targetId: id, meta: { email: employer.email, items: [rowSnapshot(employer, ["email"])] } });
  return NextResponse.json({ ok: true });
}
