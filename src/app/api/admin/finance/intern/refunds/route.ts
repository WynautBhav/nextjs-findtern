import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { gatewayMinor } from "@/lib/admin/finance/candidate-money";
import { logDecision } from "@/lib/admin/finance/intern-refunds";
import { loadInternRefunds } from "@/lib/admin/finance/intern-refunds-load";
import { issueCreditNote } from "@/lib/credit-notes/credit-notes-db";
import { getDb } from "@/lib/db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { GUARANTEE_REFUND_REASON } from "@/lib/guarantee-refund";
import { requireMutation } from "@/lib/guards-mutation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class Refused extends Error {
  constructor(readonly msg: string) {
    super(msg);
  }
}

/**
 * Log payment (Billing › Intern › Refunds): records a refund the team already paid outside the gateway (bank, UPI) with its
 * reference ID. Accounts write only (requireMutation, /api/admin/finance rule). The row is recomputed from the database,
 * never trusted from the browser: only an Eligible candidate, at most what they paid. The refund row (settled), its
 * credit note and the audit entry land together. One live refund per payment and one use per reference ID are unique
 * indexes on payment_refunds, so a double click or a second admin cannot log it twice.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { internId?: unknown; amountMinor?: unknown; reference?: unknown } | null;
  if (!body || typeof body.internId !== "string" || !body.internId || body.internId.length > 80) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  try {
    const [row] = await loadInternRefunds({ internId: body.internId });
    const d = logDecision(row, body.amountMinor, body.reference);
    if (!d.ok) return NextResponse.json({ error: d.error }, { status: d.status });
    const payment = row.payment!;
    const actor = guard.session.uid;

    // The refund row and its credit note are in the payment's own currency (a USD fee is shown in ₹ at ₹100 = $1).
    const gw = gatewayMinor(d.amountMinor, payment.currency);
    if (gw <= 0) return NextResponse.json({ error: "This amount is too small to refund on a USD payment." }, { status: 422 });
    const currency = (payment.currency ?? "INR").toUpperCase();
    const result = await withPgTransaction(async (c) => {
      const used = await c.query(`SELECT 1 FROM payment_refunds WHERE gateway_refund_id = $1 LIMIT 1`, [d.reference]);
      if (used.rows[0]) throw new Refused("This reference ID is already recorded on another refund.");
      const made = await c.query(
        `INSERT INTO payment_refunds (intern_payment_id, amount_minor, status, gateway_refund_id, idempotency_key, reason, raw, actor, initiated_at, settled_at)
         VALUES ($1, $2, 'refunded', $3, $4, $5, $6, $7, now(), now()) ON CONFLICT DO NOTHING RETURNING id`,
        [payment.rowId, gw, d.reference, `manual:${payment.rowId}:${d.reference}`, GUARANTEE_REFUND_REASON, JSON.stringify({ method: "manual", loggedBy: actor, amountInrMinor: d.amountMinor }), actor],
      );
      const id = made.rows[0]?.id as string | undefined;
      if (!id) throw new Refused("A refund for this payment was already started or logged. Reload the list.");
      const cn = await issueCreditNote(c, { kind: "intern_payment", id: payment.rowId, amountMinor: gw, currency, reasonCode: "guarantee_refund", reason: GUARANTEE_REFUND_REASON, refundId: id, actorId: actor, key: `guarantee_${id}` });
      if (cn.kind !== "issued" && cn.kind !== "duplicate") throw new Refused("Not saved: its credit note could not be issued (earlier credit notes on this fee leave less than this amount).");
      return { id, creditNote: cn.note.number };
    });

    await recordAdminAudit(getDb(), {
      adminId: actor, action: "refund.log", targetType: "payment_refunds", targetId: result.id,
      meta: { internId: row.internId, amountMinor: d.amountMinor, paidMinor: row.paidMinor, reference: d.reference, creditNote: result.creditNote, reason: GUARANTEE_REFUND_REASON, refundDate: row.refundDate },
    });
    return NextResponse.json({ ok: true, refundId: result.id, reference: d.reference, amountMinor: d.amountMinor, creditNote: result.creditNote });
  } catch (error) {
    if (error instanceof Refused) return NextResponse.json({ error: error.msg }, { status: 409 });
    console.error("[admin/finance/intern/refunds] log failed", error);
    return NextResponse.json({ error: "Could not save the refund. Nothing was recorded." }, { status: 500 });
  }
}
