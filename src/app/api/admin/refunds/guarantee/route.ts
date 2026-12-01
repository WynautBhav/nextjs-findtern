import { NextResponse } from "next/server";

import { requireMutation } from "@/lib/guards-mutation";
import { issueCreditNote } from "@/lib/credit-notes/credit-notes-db";
import { getDb } from "@/lib/db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { recordAdminAudit } from "@/lib/admin/audit";
import { loadGuaranteeRefunds } from "@/lib/admin/guarantee-refunds-load";
import { GUARANTEE_REFUND_REASON, guaranteeRefundDecision } from "@/lib/guarantee-refund";
import { gatewayMinor } from "@/lib/admin/finance/candidate-money";
import { createGuaranteeRefund } from "@/lib/refunds/refunds-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Thrown inside the transaction so the refund row is rolled back with the credit note that could not be issued. */
class CreditNoteRefused extends Error {}

const MESSAGES = {
  bad_amount: "The amount does not match what is owed. Reload the list.",
  not_due: "This student's refund is not due, or it was already started or paid.",
  no_gateway_payment: "This fee was not paid through Razorpay for the full amount, so it cannot be sent back from here.",
  credit_note_refused: "The refund was not started: its credit note could not be issued (credit notes already issued on this fee leave less than the refund). Start it without a credit note, or void the earlier one.",
} as const;

/**
 * Starts a guarantee-window refund: recomputes what is owed from the database (never from the browser), then creates the
 * refund row the usual Refunds flow sends to Razorpay. Needs Accounts write (the /api/admin/refunds rule, enforced by
 * requireMutation), a confirmed amount equal to the amount owed, and a window that has closed. One live refund per payment.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { internId?: unknown; amountMinor?: unknown; issueCreditNote?: unknown } | null;
  if (!body || typeof body.internId !== "string" || !body.internId || body.internId.length > 80) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  try {
    const { rows } = await loadGuaranteeRefunds({ internId: body.internId });
    const row = rows[0];
    if (!row) return NextResponse.json({ error: "No guarantee refund for this student" }, { status: 404 });
    const decision = guaranteeRefundDecision(row.result, row.target, body.amountMinor);
    if (!decision.ok) return NextResponse.json({ error: MESSAGES[decision.reason], reason: decision.reason }, { status: decision.httpStatus });
    const withNote = body.issueCreditNote !== false;
    const paymentRowId = row.target!.paymentRowId;
    // One transaction: the refund row and its credit note land together, or neither does.
    const result = await withPgTransaction(async (c) => {
      const made = await createGuaranteeRefund({ paymentRowId, amountMinor: gatewayMinor(decision.amountMinor, row.target!.currency), actor: guard.session.uid }, c); // the owed ₹ goes to the gateway in the payment's own currency
      if (!made || !withNote) return { created: made, creditNote: null, refused: null };
      const cn = await issueCreditNote(c, { kind: "intern_payment", id: paymentRowId, amountMinor: decision.amountMinor, currency: "INR" /* intern fees are rupees only */, reasonCode: "guarantee_refund", reason: GUARANTEE_REFUND_REASON, refundId: made.id, actorId: guard.session.uid, key: `guarantee_${made.id}` });
      if (cn.kind === "issued" || cn.kind === "duplicate") return { created: made, creditNote: cn.note.number, refused: null };
      throw new CreditNoteRefused();
    }).catch((e) => (e instanceof CreditNoteRefused ? ({ created: null, creditNote: null, refused: true } as const) : Promise.reject(e)));
    if (result.refused) return NextResponse.json({ error: MESSAGES.credit_note_refused, reason: "credit_note_refused" }, { status: 409 });
    const created = result.created;
    if (!created) return NextResponse.json({ error: MESSAGES.not_due, reason: "not_due" }, { status: 409 });
    await recordAdminAudit(getDb(), {
      adminId: guard.session.uid, action: "refund.create", targetType: "payment_refunds", targetId: created.id,
      meta: { refundId: created.id, internId: body.internId, amountMinor: decision.amountMinor, creditNote: result.creditNote, reason: GUARANTEE_REFUND_REASON, windowEnds: row.result.windowEnd, refundDate: row.result.eligibleOn },
    });
    return NextResponse.json({ ok: true, refundId: created.id, amountMinor: decision.amountMinor, creditNote: result.creditNote });
  } catch (error) {
    console.error("[admin/refunds/guarantee] failed", error);
    return NextResponse.json({ error: "Could not start the refund" }, { status: 500 });
  }
}
