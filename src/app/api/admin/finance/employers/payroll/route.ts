import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { createPayrollSchema, firstOfMonthIst } from "@/lib/admin/payroll/validate";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/**
 * Billing › Employers › Payroll: create an engagement. Admin with transactions:write only (also enforced by the proxy rule
 * for /api/admin/finance). The body is strict (no status, createdBy or other columns can be smuggled in); the employer and
 * the candidate (role intern) must exist, and a pair can have only one ACTIVE payroll: the advisory lock serialises two
 * admins creating the same pair, since the table has no unique index for it.
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Creating a payroll needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const parsed = createPayrollSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the employer, candidate, pay, fee and the three days (1 to 31)." }, { status: 400 });
  const b = { ...parsed.data, startDate: parsed.data.startDate ?? firstOfMonthIst() };

  const db = getDb();
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payroll:${b.employerId}:${b.candidateId}`}))`);
    const [employer] = await tx.select({ id: schema.employers.id }).from(schema.employers).where(eq(schema.employers.id, b.employerId)).limit(1);
    if (!employer) return { error: "Unknown employer", status: 404 } as const;
    const [candidate] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.id, b.candidateId), eq(schema.users.role, "intern")))
      .limit(1);
    if (!candidate) return { error: "Unknown candidate", status: 404 } as const;
    const [dupe] = await tx
      .select({ id: schema.payrolls.id })
      .from(schema.payrolls)
      .where(and(eq(schema.payrolls.employerId, b.employerId), eq(schema.payrolls.candidateId, b.candidateId), eq(schema.payrolls.status, "active")))
      .limit(1);
    if (dupe) return { error: "This candidate already has an active payroll with this employer. Deactivate it first.", status: 409 } as const;

    const now = new Date();
    const [row] = await tx
      .insert(schema.payrolls)
      .values({ ...b, status: "active", createdBy: guard.session.uid, createdAt: now, updatedAt: now })
      .returning({ id: schema.payrolls.id });
    await recordAdminAudit(
      tx,
      { adminId: guard.session.uid, action: "payroll.created", targetType: "payrolls", targetId: row.id, meta: { ...b } },
      { strict: true },
    );
    return { id: row.id } as const;
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result, { status: 201 });
}
