import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { getDb, schema } from "@/lib/db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";
import { recordManualEmployerRefund, recordManualExtraRefund } from "@/lib/refunds/employer-refund";

const bodySchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD"]),
  referenceId: z.string().trim().min(1).max(64),
  refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3).max(300),
  /** One per opened dialog: a double submit of the same form records once. */
  idempotencyKey: z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
  /** Issue the GST credit note for this refund in the same step (the default); false records the refund alone. */
  issueCreditNote: z.boolean().default(true),
  /** Return an extra payment on this order (a second payment, or one refused for its amount) instead of the order's own money. No credit note: it was never invoiced. */
  extraPaymentId: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
}).strict();

const REFUSAL: Record<string, [number, string]> = {
  invalid: [400, "Amount, bank reference, a refund date that is not in the future and a reason are required."],
  not_paid: [409, "Only a paid order can be refunded."],
  wrong_currency: [400, "A refund is in the order's currency."],
  duplicate: [409, "This refund was already recorded."],
  over_refundable: [409, "That is more than is left to refund on this order."],
  credit_note_refused: [409, "The refund was not recorded: its credit note could not be issued (credit notes already issued on this order leave less than the refund). Record the refund without a credit note, or void the earlier one."],
  not_found: [404, "Order not found"],
  not_extra: [404, "That payment is not an extra payment on this order."],
};

/**
 * Accounts records a refund it paid by bank transfer on an employer order (owner, 1 Dec 2026): partial allowed,
 * capped at what is left, in the order's currency, with reference, date and reason; audited. A GST credit note is issued in the same
 * transaction unless `issueCreditNote` is false; its number goes on the refund entry.
 * The cap is checked under a row lock in the same transaction as the write.
 */
export async function POST(req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: REFUSAL.invalid[1] }, { status: 400 });
  const { orderId } = await params;
  const [order] = await getDb().select({ id: schema.employerPayments.id }).from(schema.employerPayments).where(eq(schema.employerPayments.orderId, orderId)).limit(1);
  if (!order) return NextResponse.json({ error: REFUSAL.not_found[1] }, { status: 404 });
  const b = parsed.data;
  if (b.extraPaymentId) {
    const extra = await withPgTransaction((c) =>
      recordManualExtraRefund(c, { orderRowId: order.id, paymentId: b.extraPaymentId!, amountMinor: b.amountMinor, currency: b.currency, referenceId: b.referenceId, refundedOn: b.refundedOn, reason: b.reason, actorId: guard.session.uid, key: b.idempotencyKey }),
    );
    if (extra.kind === "recorded") return NextResponse.json({ ok: true, leftMinor: extra.leftAfterMinor });
    const [status, error] = REFUSAL[extra.kind] ?? [400, "The refund could not be recorded."];
    return NextResponse.json({ error, ...("leftMinor" in extra && extra.leftMinor != null ? { leftMinor: extra.leftMinor } : {}) }, { status });
  }
  const out = await withPgTransaction((c) =>
    recordManualEmployerRefund(c, { orderRowId: order.id, amountMinor: b.amountMinor, currency: b.currency, referenceId: b.referenceId, refundedOn: b.refundedOn, reason: b.reason, actorId: guard.session.uid, key: b.idempotencyKey, issueCreditNote: b.issueCreditNote }),
  );
  if (out.kind === "recorded") return NextResponse.json({ ok: true, refundedMinor: out.refundedAfterMinor, paidMinor: out.paidMinor, creditNote: out.entry.creditNote ?? null });
  const [status, error] = REFUSAL[out.kind] ?? [400, "The refund could not be recorded."];
  return NextResponse.json({ error, ...("leftMinor" in out && out.leftMinor != null ? { leftMinor: out.leftMinor } : {}) }, { status });
}
