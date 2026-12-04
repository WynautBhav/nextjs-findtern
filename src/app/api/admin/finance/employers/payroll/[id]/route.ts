import { and, eq, ne, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { patchPayrollSchema } from "@/lib/admin/payroll/validate";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

const TERM_KEYS = ["currency", "annualCtcMinor", "feeBps", "timesheetDay", "employerTransferDay", "candidatePayoutDay", "startDate"] as const;

/**
 * Billing › Employers › Payroll: edit the terms, deactivate (to Past Payroll, with a reason) or reactivate. Admin with
 * transactions:write only. The body is strict, so the employer, the candidate and every other column are untouchable here;
 * the row is locked FOR UPDATE, so a deactivate racing an edit or a reactivate cannot interleave. An inactive payroll's terms are read-only.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Changing a payroll needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const { id } = await ctx.params;
  if (!id || id.length > 64) return NextResponse.json({ error: "Unknown payroll" }, { status: 404 });
  const parsed = patchPayrollSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the pay, fee and days (1 to 31); a reason of 3 to 300 characters is needed to deactivate." }, { status: 400 });
  const body = parsed.data;

  const P = schema.payrolls;
  const result = await getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(P).where(eq(P.id, id)).for("update").limit(1);
    if (!row) return { error: "Unknown payroll", status: 404 } as const;
    const now = new Date();
    const audit = (action: "payroll.updated" | "payroll.deactivated" | "payroll.reactivated", meta: Record<string, unknown>) =>
      recordAdminAudit(tx, { adminId: guard.session.uid, action, targetType: "payrolls", targetId: id, meta: { employerId: row.employerId, candidateId: row.candidateId, ...meta } }, { strict: true });

    if ("status" in body && body.status === "inactive") {
      if (row.status === "inactive") return { error: "This payroll is already inactive.", status: 409 } as const;
      await tx.update(P).set({ status: "inactive", deactivatedAt: now, deactivatedReason: body.reason, updatedAt: now }).where(eq(P.id, id));
      await audit("payroll.deactivated", { before: { status: "active" }, after: { status: "inactive", reason: body.reason } });
      return { ok: true } as const;
    }

    if ("status" in body) {
      if (row.status === "active") return { error: "This payroll is already active.", status: 409 } as const;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payroll:${row.employerId}:${row.candidateId}`}))`);
      const [other] = await tx
        .select({ id: P.id })
        .from(P)
        .where(and(eq(P.employerId, row.employerId), eq(P.candidateId, row.candidateId), eq(P.status, "active"), ne(P.id, id)))
        .limit(1);
      if (other) return { error: "This candidate already has an active payroll with this employer.", status: 409 } as const;
      await tx.update(P).set({ status: "active", deactivatedAt: null, deactivatedReason: null, updatedAt: now }).where(eq(P.id, id));
      await audit("payroll.reactivated", { before: { status: "inactive", reason: row.deactivatedReason }, after: { status: "active" } });
      return { ok: true } as const;
    }

    if (row.status !== "active") return { error: "An inactive payroll is read-only. Reactivate it to change the terms.", status: 409 } as const;
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const k of TERM_KEYS) {
      if (body[k] !== undefined && body[k] !== row[k]) {
        before[k] = row[k];
        after[k] = body[k];
      }
    }
    if (Object.keys(after).length === 0) return { ok: true } as const;
    if ("currency" in after || "startDate" in after) {
      const [recorded] = await tx.select({ id: schema.payrollMonths.id }).from(schema.payrollMonths).where(eq(schema.payrollMonths.payrollId, id)).limit(1);
      if (recorded) return { error: "Currency and start month are locked once months are recorded.", status: 409 } as const;
    }
    await tx.update(P).set({ ...after, updatedAt: now }).where(eq(P.id, id));
    await audit("payroll.updated", { before, after });
    return { ok: true } as const;
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
