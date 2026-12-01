import { NextResponse } from "next/server";
import { z } from "zod";

import { allows } from "@/lib/admin/permissions";
import { CREDIT_NOTE_KINDS, REASON_CODES } from "@/lib/credit-notes/plan";
import { issueCreditNote } from "@/lib/credit-notes/credit-notes-db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";

// Strict: the party, number, split, status and author are decided here, so a body that sends them is refused, not trusted.
const bodySchema = z.strictObject({
  againstKind: z.enum(CREDIT_NOTE_KINDS),
  againstId: z.string().trim().min(1).max(80),
  amountMinor: z.number().int().positive().max(1_000_000_000),
  currency: z.enum(["INR", "USD"]),
  reasonCode: z.enum(REASON_CODES),
  reason: z.string().trim().min(3).max(300),
  /** The refund this documents (a raw.refunds entry id, or a payment_refunds id for an intern fee). */
  refundId: z.string().trim().min(1).max(120).optional(),
  employerCreditId: z.string().trim().min(1).max(80).optional(),
  /** One per opened dialog: a double submit of the same form issues once. */
  idempotencyKey: z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/),
});

const REFUSAL: Record<string, [number, string]> = {
  invalid: [400, "Amount, reason and reason code are required."],
  not_found: [404, "Invoice not found"],
  not_paid: [409, "Only a paid invoice can be credited."],
  wrong_currency: [400, "A credit note is in the invoice's currency."],
  over_cap: [409, "That is more than is left to credit on this invoice."],
  bad_refund: [400, "That refund is not on this invoice, or it is for less than this credit note."],
  refund_has_note: [409, "This refund already has a credit note."],
  bad_credit: [400, "That timesheet credit is not this company's."],
  key_conflict: [409, "This request id was already used for another invoice."],
};

/**
 * Accounts issues a GST credit note against one issued invoice (employer order, intern fee or college seat batch). The party,
 * number and GST split come from the invoice, never from the body: the split uses the invoice's own buyer, so it reverses what
 * was charged. Capped, under a row lock, at the invoice amount less credit notes already issued; idempotent on the form's key;
 * audited in the same transaction.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: REFUSAL.invalid[1] }, { status: 400 });
  const b = parsed.data;
  const out = await withPgTransaction((c) =>
    issueCreditNote(c, { kind: b.againstKind, id: b.againstId, amountMinor: b.amountMinor, currency: b.currency, reasonCode: b.reasonCode, reason: b.reason, refundId: b.refundId, employerCreditId: b.employerCreditId, actorId: guard.session.uid, key: b.idempotencyKey }),
  );
  if (out.kind === "issued") return NextResponse.json({ ok: true, creditNote: out.note }, { status: 201 });
  if (out.kind === "duplicate") return NextResponse.json({ ok: true, duplicate: true, creditNote: out.note });
  const [status, error] = REFUSAL[out.kind] ?? [400, "The credit note could not be issued."];
  return NextResponse.json({ error, ...(out.kind === "over_cap" ? { leftMinor: out.leftMinor } : {}) }, { status });
}
