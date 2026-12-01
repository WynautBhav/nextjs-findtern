import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { voidCreditNote } from "@/lib/credit-notes/credit-notes-db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";

const bodySchema = z.strictObject({ reason: z.string().trim().min(3).max(300) });

/**
 * Voids an issued credit note (the reason is required). It keeps its number, stops counting toward the invoice's cap, and a
 * refund that showed it is back to "credit note needed". Audited in the same transaction.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Say why the credit note is voided (3 to 300 characters)." }, { status: 400 });
  const { id } = await params;
  const out = await withPgTransaction((c) => voidCreditNote(c, { id, reason: parsed.data.reason, actorId: guard.session.uid }));
  if (out.kind === "voided") return NextResponse.json({ ok: true, creditNote: out.note });
  if (out.kind === "not_found") return NextResponse.json({ error: "Credit note not found" }, { status: 404 });
  if (out.kind === "already_void") return NextResponse.json({ error: "This credit note is already void." }, { status: 409 });
  return NextResponse.json({ error: "Say why the credit note is voided (3 to 300 characters)." }, { status: 400 });
}
