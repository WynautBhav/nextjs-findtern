import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { getDb, schema } from "@/lib/db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";
import { recordManualEmployerRefund } from "@/lib/refunds/employer-refund";

const bodySchema = z.object({
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD"]),
  referenceId: z.string().trim().min(1).max(64),
  refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3).max(300),
  /** One per opened dialog: a double submit of the same form records once. */
  idempotencyKey: z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
});

const REFUSAL: Record<string, [number, string]> = {
  invalid: [400, "Amount, bank reference, a refund date that is not in the future and a reason are required."],
  not_paid: [409, "Only a paid order can be refunded."],
  wrong_currency: [400, "A refund is in the order's currency."],
  duplicate: [409, "This refund was already recorded."],
  over_refundable: [409, "That is more than is left to refund on this order."],
  not_found: [404, "Order not found"],
};

/**
 * Accounts records a refund it paid by bank transfer on an employer order (owner, 1 Dec 2026): partial allowed,
 * capped at what is left, in the order's currency, with reference, date and reason; audited; no credit note.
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
  const out = await withPgTransaction((c) =>
    recordManualEmployerRefund(c, { orderRowId: order.id, amountMinor: b.amountMinor, currency: b.currency, referenceId: b.referenceId, refundedOn: b.refundedOn, reason: b.reason, actorId: guard.session.uid, key: b.idempotencyKey }),
  );
  if (out.kind === "recorded") return NextResponse.json({ ok: true, refundedMinor: out.refundedAfterMinor, paidMinor: out.paidMinor });
  const [status, error] = REFUSAL[out.kind] ?? [400, "The refund could not be recorded."];
  return NextResponse.json({ error, ...("leftMinor" in out && out.leftMinor != null ? { leftMinor: out.leftMinor } : {}) }, { status });
}
