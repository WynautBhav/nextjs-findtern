import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { checkActualDate, checkMonthWindow, isMonthParam, monthInputSchema } from "@/lib/admin/payroll/month-input";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { todayIst } from "@/lib/offer";

const DATE_KEYS = ["timesheetSubmittedOn", "employerReceivedOn", "candidatePaidOn"] as const;

const pick = (r: { timesheetSubmittedOn: string | null; employerReceivedOn: string | null; candidatePaidOn: string | null; salaryPaidMinor: number | null } | undefined) => ({
  timesheetSubmittedOn: r?.timesheetSubmittedOn ?? null,
  employerReceivedOn: r?.employerReceivedOn ?? null,
  candidatePaidOn: r?.candidatePaidOn ?? null,
  salaryPaidMinor: r?.salaryPaidMinor ?? null,
});

/** Record the actual dates / salary paid of one month of an active payroll (null clears a field). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; month: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  if (!allows(guard.session.permissions, ["transactions:write"])) {
    return NextResponse.json({ error: "Recording payroll needs the Accounts permission (transactions:write)" }, { status: 403 });
  }
  const { id, month } = await params;
  if (!isMonthParam(month) || id.length < 1 || id.length > 64) return NextResponse.json({ error: "Unknown payroll month" }, { status: 400 });
  const parsed = monthInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the dates and the salary amount." }, { status: 400 });
  const b = parsed.data;
  const today = todayIst();

  const R = schema.payrolls;
  const M = schema.payrollMonths;
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    // The lock serialises two admins recording the same month (the unique index is the backstop).
    const [payroll] = await tx.select().from(R).where(eq(R.id, id)).for("update").limit(1);
    if (!payroll) return { error: "Payroll not found", status: 404 } as const;
    if (payroll.status !== "active") return { error: "Past payroll is read-only", status: 409 } as const;
    const windowProblem = checkMonthWindow(payroll.startDate, month, today);
    if (windowProblem) return { error: windowProblem, status: 400 } as const;
    for (const k of DATE_KEYS) {
      const v = b[k];
      const problem = v ? checkActualDate(month, v, today) : null;
      if (problem) return { error: problem, status: 400 } as const;
    }

    const [before] = await tx.select().from(M).where(and(eq(M.payrollId, id), eq(M.month, month))).limit(1);
    // Marking the candidate paid without an amount means the full monthly salary.
    const salary =
      b.salaryPaidMinor !== undefined
        ? b.salaryPaidMinor
        : b.candidatePaidOn && before?.salaryPaidMinor == null
          ? Math.round(payroll.annualCtcMinor / 12)
          : undefined;
    // Only the four recorded fields can change: nothing else from the body reaches the row.
    const patch = {
      ...(b.timesheetSubmittedOn !== undefined && { timesheetSubmittedOn: b.timesheetSubmittedOn }),
      ...(b.employerReceivedOn !== undefined && { employerReceivedOn: b.employerReceivedOn }),
      ...(b.candidatePaidOn !== undefined && { candidatePaidOn: b.candidatePaidOn }),
      ...(salary !== undefined && { salaryPaidMinor: salary }),
    };
    const [after] = await tx
      .insert(M)
      .values({ payrollId: id, month, ...patch })
      .onConflictDoUpdate({ target: [M.payrollId, M.month], set: { ...patch, updatedAt: new Date() } })
      .returning();
    await recordAdminAudit(
      tx,
      {
        adminId: guard.session.uid,
        action: "payroll.month_recorded",
        targetType: "payroll_months",
        targetId: after.id,
        meta: { payrollId: id, month, before: pick(before), after: pick(after) },
      },
      { strict: true },
    );
    return { row: { month, ...pick(after) } } as const;
  });
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result.row);
}
