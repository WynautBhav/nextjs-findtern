import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { withLock } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { createSchema, manualPayoutValues, paidOnProblem, payrollHireProblem } from "@/lib/admin/billing/stipend";
import { schema } from "@/lib/db";
import { isHiredProposal } from "@/lib/hire-status";
import { requireMutation } from "@/lib/guards-mutation";
import { parseOffer } from "@/lib/offer";
import { loadPlacementDue, lockPlacement } from "@/lib/admin/stipend-queue";

/**
 * Log a stipend, a completion bonus or a payroll salary that was paid outside the app. It is an ordinary paid `intern_payouts` row (see lib/admin/billing/stipend),
 * so the candidate's own Stipend page shows it at once. Admin only (transactions:write via the proxy rule), CSRF-checked,
 * audited in the same transaction. The row is built from the validated fields only: status, kind and raw are not accepted from the client.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const body = parsed.data;
  const late = paidOnProblem(body.paidOn, new Date(), body.paidTime);
  if (late) return NextResponse.json({ error: late }, { status: 400 });

  // One lock per candidate and reference: a double click or two tabs cannot both pass the duplicate check.
  const result = await withLock(`stipend-log:${body.internId}:${body.referenceId.toLowerCase()}`, async (tx) => {
    if (body.kind === "completion_bonus") {
      // The row must belong to this candidate's own hired internship, and a hire has one bonus (unique index; checked here for a plain message).
      const [hire] = await tx.select({ id: schema.proposals.id, status: schema.proposals.status, hiredAt: schema.proposals.hiredAt }).from(schema.proposals).where(and(eq(schema.proposals.id, body.proposalId ?? ""), eq(schema.proposals.internId, body.internId))).limit(1);
      if (!hire || !isHiredProposal(hire)) return { error: "That internship was not found for this candidate", status: 404 } as const;
      const [have] = await tx.select({ id: schema.internPayouts.id }).from(schema.internPayouts).where(and(eq(schema.internPayouts.bonusProposalId, hire.id), eq(schema.internPayouts.kind, "completion_bonus"))).limit(1);
      if (have) return { error: "A completion bonus is already recorded for this internship. Mark that one paid instead.", status: 409 } as const;
    }
    if (body.kind === "payroll") {
      // A salary payment is for this candidate's own hired payroll (USD full-time) offer.
      const [hire] = await tx.select({ status: schema.proposals.status, hiredAt: schema.proposals.hiredAt, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency }).from(schema.proposals).where(and(eq(schema.proposals.id, body.proposalId ?? ""), eq(schema.proposals.internId, body.internId))).limit(1);
      if (!hire) return { error: "That offer was not found for this candidate", status: 404 } as const;
      const problem = payrollHireProblem(hire);
      if (problem) return { error: problem, status: 409 } as const;
    }
    if ((body.kind ?? "stipend") === "stipend" && body.proposalId) {
      // A stipend tied to an internship: the candidate's own hired internship (not a full-time offer).
      const [hire] = await tx.select({ status: schema.proposals.status, hiredAt: schema.proposals.hiredAt, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency }).from(schema.proposals).where(and(eq(schema.proposals.id, body.proposalId), eq(schema.proposals.internId, body.internId))).limit(1);
      if (!hire || !isHiredProposal(hire)) return { error: "That internship was not found for this candidate", status: 404 } as const;
      if (parseOffer(hire.offerDetails, hire.currency).fullTime) return { error: "That hire is a full-time offer, which has no stipend", status: 409 } as const;
      // One month at a time, against the server's own figures: the placement is locked so two logs for the same month
      // (two tabs, two references) cannot both pass, and the month, stipend and amount are checked, not trusted.
      await lockPlacement(tx, body.proposalId);
      const { due } = await loadPlacementDue(tx, body.internId, body.proposalId);
      if (!due || due.monthlyShareMinor <= 0) return { error: "This internship carries no stipend", status: 409 } as const;
      if (due.remainingMonths <= 0) return { error: "Every month of this internship is already paid", status: 409 } as const;
      if (body.amountMinor > due.monthlyShareMinor) return { error: "The amount is more than one month's stipend", status: 400 } as const;
      if (body.breakdown) {
        if (body.breakdown.month !== due.paidMonths + 1) return { error: `Month ${due.paidMonths + 1} is the next one to pay. Refresh the page.`, status: 409 } as const;
        if (body.breakdown.monthlyMinor !== due.monthlyShareMinor) return { error: "The monthly stipend changed. Refresh the page.", status: 409 } as const;
        if (body.breakdown.monthlyMinor - body.breakdown.deductionMinor !== body.amountMinor) return { error: "The amount must be the month's stipend less the deduction", status: 400 } as const;
      }
    }
    const [intern] = await tx.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, body.internId), eq(schema.users.role, "intern"))).limit(1);
    if (!intern) return { error: "That candidate was not found", status: 404 } as const;
    const [dup] = await tx
      .select({ id: schema.internPayouts.id })
      .from(schema.internPayouts)
      .where(and(eq(schema.internPayouts.internId, body.internId), sql`lower(${schema.internPayouts.referenceId}) = ${body.referenceId.toLowerCase()}`))
      .limit(1);
    if (dup) return { error: "This bank reference is already recorded for this candidate", status: 409 } as const;
    const [payout] = await tx.insert(schema.internPayouts).values(manualPayoutValues(body, guard.session.uid)).returning();
    const linkedHire = payout.bonusProposalId ?? (payout.kind === "payroll" ? body.proposalId : undefined);
    // Strict, inside the transaction: a failed audit row rolls the entry back instead of leaving an unlogged money record.
    await recordAdminAudit(
      tx,
      { adminId: guard.session.uid, action: "payout.manual_log", targetType: "payout", targetId: payout.id, meta: { internId: body.internId, amountMinor: body.amountMinor, currency: body.currency, referenceId: body.referenceId, paidOn: body.paidOn, paidAt: payout.paidAt?.toISOString(), kind: payout.kind, ...(linkedHire ? { proposalId: linkedHire } : {}), ...(body.breakdown && body.proposalId ? { proposalId: body.proposalId, month: body.breakdown.month, deductionMinor: body.breakdown.deductionMinor } : {}) } },
      { strict: true },
    );
    return { payout } as const;
  }).catch((e: unknown) => {
    // A bonus raced in by the completion job between the check and the insert: the unique index (one bonus per hire) says no.
    const code = (e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;
    if (code === "23505" && body.kind === "completion_bonus") return { error: "A completion bonus is already recorded for this internship. Mark that one paid instead.", status: 409 } as const;
    throw e;
  });

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ id: result.payout.id }, { status: 201 });
}
