import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { requireMutation } from "@/lib/guards-mutation";
import { issueManualInvoice, type IssueInput } from "@/lib/manual-invoice-db";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const int = z.number().int().min(0).max(2_000_000_000);
const line = z.object({ description: z.string().trim().min(1).max(160), sac: z.string().regex(/^\d{4,8}$/).optional(), quantity: int, unitMinor: int });
const common = {
  /** Who is billed: a company's id, or a college's id for the two college types. */
  partyId: z.string().trim().min(1).max(64),
  currency: z.enum(["INR", "USD"]),
  dueOn: day.optional(),
  note: z.string().trim().max(500).optional(),
  /** One per opened form: a double submit of the same form issues once. */
  idempotencyKey: z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
};

// `type` picks the shape; unknown fields are dropped (never stored), and `payroll` is not here: it is issued from the placement.
const bodySchema = z.discriminatedUnion("type", [
  z.object({ ...common, type: z.literal("custom_hiring_fee"), candidates: int, perHireMinor: int }),
  z.object({ ...common, type: z.literal("bulk_package"), hires: int, priceMinor: int }),
  z.object({
    ...common,
    type: z.literal("instalment"),
    description: z.string().trim().min(1).max(120),
    totalMinor: int,
    partNo: int,
    parts: int,
    percent: z.number().min(0).max(100).optional(),
    amountMinor: int.optional(),
    /** Part 1 opens a plan (the answer carries its `instalmentGroup`); every later part sends it back. */
    groupId: z.string().uuid().optional(),
  }),
  z.object({ ...common, type: z.literal("monthly_consolidated"), lines: z.array(line).min(1).max(50) }),
  z.object({ ...common, type: z.literal("pro_subscription"), annualPriceMinor: int, days: int }),
  z.object({ ...common, type: z.literal("college_seats"), seats: int, unitMinor: int.optional() }),
  z.object({ ...common, type: z.literal("college_bonus_setoff"), seats: int, unitMinor: int.optional(), creditMinor: int.optional() }),
  z.object({ ...common, type: z.literal("offline_payment"), lines: z.array(line).min(1).max(50), reference: z.string().trim().min(3).max(120), receivedOn: day }),
]);

/**
 * Issue a hand-made invoice (custom hiring fee, bulk package, instalment, monthly consolidated, Pro subscription, college seats
 * with or without a bonus set-off, or an offline payment already received). Due at first (offline payments are created paid);
 * revenue counts it only once PATCH ./[id] marks it paid. Accounts only (transactions:write); the amounts are checked by the pure
 * `manualInvoiceDraft`, never trusted from the form.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Issuing an invoice needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the invoice type, the amounts and the dates." }, { status: 400 });
  const { partyId, idempotencyKey, ...input } = parsed.data;
  const groupId = "groupId" in input ? input.groupId : undefined;
  const result = await issueManualInvoice({ input: input as IssueInput, partyId, actorId: guard.session.uid, key: idempotencyKey, groupId });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
}
