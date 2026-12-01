import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";
import { resolveEmployerCredit } from "@/lib/refunds/employer-credit-resolve";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rollover") }),
  z.object({ action: z.literal("dismiss"), reason: z.string().trim().min(3).max(300) }),
  z.object({
    action: z.literal("refund"),
    referenceId: z.string().trim().min(1).max(64),
    refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().trim().max(300).optional(),
  }),
]);

const STATUS: Record<string, [number, string]> = {
  not_found: [404, "Unknown surplus"],
  already: [409, "This surplus was already decided. Refresh the page."],
  invalid: [400, "A reason (dismiss), or a bank reference and refund date (refund), is required."],
};

/** Admin decides a timesheet surplus: roll it over onto the company's next payment, refund it, or dismiss it with a reason. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: STATUS.invalid[1] }, { status: 400 });
  const { id } = await ctx.params;
  const out = await withPgTransaction((c) => resolveEmployerCredit(c, { creditId: id, actorId: guard.session.uid, ...parsed.data }));
  if (out.kind === "done") return NextResponse.json({ ok: true, status: out.status });
  if (out.kind === "refused") return NextResponse.json({ error: out.error }, { status: 409 });
  const [status, error] = STATUS[out.kind];
  return NextResponse.json({ error }, { status });
}
