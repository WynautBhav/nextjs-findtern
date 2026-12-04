import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";
import { todayIst } from "@/lib/offer";
import { recordHoursRefund } from "@/lib/refunds/employer-hours-refund-write";

const bodySchema = z
  .object({
    proposalId: z.string().trim().min(1).max(64),
    month: z.number().int().min(1).max(60),
    amountMinor: z.number().int().min(0).max(1_000_000_000),
    referenceId: z.string().trim().max(64).default(""),
    endContract: z.boolean().default(false),
    reason: z.string().trim().max(300).default(""),
  })
  .strict();

/**
 * Billing › Employers › Refunds (owner sketch, 4 Dec 2026): Log refund, Refund only, and Refund & end contract. Admin with
 * transactions:write only. The body names the hire and the month it saw; the server works the month and its charge out again
 * (recordHoursRefund), so the amount, the order and the company are never taken from the form.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the amount, payment reference and reason." }, { status: 400 });
  const b = parsed.data;
  const out = await withPgTransaction((c) => recordHoursRefund(c, { ...b, actorId: guard.session.uid, today: todayIst(), issueCreditNote: true }));
  if (out.kind === "done") return NextResponse.json({ ok: true, refundedMinor: out.refundedMinor, ended: out.ended, creditNote: out.creditNote });
  return NextResponse.json({ error: out.error }, { status: out.status });
}
