import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { requireMutation } from "@/lib/guards-mutation";
import { settleManualInvoice } from "@/lib/manual-invoice-db";

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("paid"),
    reference: z.string().trim().min(3).max(64),
    /** The day the money arrived (YYYY-MM-DD, India); today when left out. */
    receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** A college's way of paying; bank (NEFT) when left out. */
    method: z.enum(["bank", "upi", "cheque"]).optional(),
  }),
  z.object({ action: z.literal("void"), reason: z.string().trim().min(3).max(300) }),
]);

/**
 * The only two changes an issued hand-made invoice allows: "paid" (bank reference and the day received; extends a company's Pro
 * access for a Pro invoice, raises a college's seat cap for a seat invoice) or "void" (with a reason; an unpaid one only, its number
 * is never reused). Lines, amounts, number and buyer have no endpoint.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Recording a payment needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter the bank reference (3+ characters) and the day it was received, or a reason (3+ characters) to void." }, { status: 400 });
  const b = parsed.data;
  const result = await settleManualInvoice({
    id,
    actorId: guard.session.uid,
    action: b.action === "paid" ? { kind: "paid", reference: b.reference, receivedOn: b.receivedOn, method: b.method } : { kind: "void", reason: b.reason },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
