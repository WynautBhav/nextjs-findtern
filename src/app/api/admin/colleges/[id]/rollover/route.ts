import { NextResponse } from "next/server";
import { z } from "zod";

import { redactMeta } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { parseIdempotencyKey } from "@/lib/drives/admin-rules";
import { rollOver } from "@/lib/college/rollover-db";
import { withPgTransaction } from "@/lib/db/pg-tx";
import { requireMutation } from "@/lib/guards-mutation";

const bodySchema = z.object({ amountMinor: z.number() });

type Ctx = { params: Promise<{ id: string }> };

/**
 * Admin rolls part or all of a college's bonus balance over to its next order (owner rule, 1 Dec 2026): one 'rollover'
 * debit in the wallet, which the next drive order takes automatically as credit. Refused while a withdrawal is open or
 * above the balance. Accounts only (transactions:write).
 */
export async function POST(req: Request, ctx: Ctx) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  if (!allows(g.session.permissions, ["transactions:write"])) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const key = parseIdempotencyKey(req.headers.get("idempotency-key"));
  if (!key.ok || !key.key) return NextResponse.json({ error: "Idempotency-Key must be 8 to 128 letters, digits or - _ . :" }, { status: 400 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid amount." }, { status: 400 });
  const { id } = await ctx.params;

  const out = await withPgTransaction(async (c) => {
    const known = await c.query("SELECT 1 FROM colleges WHERE id = $1", [id]);
    if (!known.rows[0]) return { ok: false as const, error: "Not found", status: 404 };
    // A double click or a retry with the same key is the same rollover: found again through the audit trail, under the wallet lock.
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`college-wallet:${id}`]);
    const prior = await c.query("SELECT 1 FROM admin_audit_log WHERE action = 'college.rollover' AND admin_id = $1 AND target_id = $2 AND meta->>'idempotencyKey' = $3 LIMIT 1", [g.session.uid, id, key.key]);
    if (prior.rows[0]) return { ok: true as const, amountMinor: parsed.data.amountMinor };
    const done = await rollOver(c, { collegeId: id, amountMinor: parsed.data.amountMinor, adminId: g.session.uid });
    if (done.ok) {
      await c.query("INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, meta) VALUES ($1, 'college.rollover', 'college', $2, $3::jsonb)", [
        g.session.uid, id, JSON.stringify(redactMeta({ amountMinor: done.amountMinor, idempotencyKey: key.key })),
      ]);
    }
    return done;
  });
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true });
}
