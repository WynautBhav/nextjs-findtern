import { eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/index.ts";
import { employerPayments, employers, payrollMonths, payrolls, users } from "../../db/schema.ts";
import { istDay } from "../../billing-plan.ts";
import { manualInvoiceStatus } from "../../payroll-invoice-view.ts";

import type { PayrollCurrency, PayrollDto, PayrollInvoiceDto, PayrollOverview, PayrollMonthDto } from "./contract.ts";
import { alertsFor, buildMonth, completedTenure, monthlyBreakdown, monthsBetween, summarizeSla, tenureOf } from "./schedule.ts";

type Db = ReturnType<typeof getDb>;
const raw = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Payrolls (optionally one) with their employer, candidate, recorded months and invoices: four queries, whatever the count. */
async function loadAll(db: Db, today: string, id?: string): Promise<PayrollDto[]> {
  const rows = await db
    .select({ p: payrolls, companyName: employers.companyName, companyEmail: employers.companyEmail, first: users.firstName, last: users.lastName, email: users.email })
    .from(payrolls)
    .innerJoin(employers, eq(employers.id, payrolls.employerId))
    .innerJoin(users, eq(users.id, payrolls.candidateId))
    .where(id ? eq(payrolls.id, id) : undefined);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.p.id);
  const monthRows = await db.select().from(payrollMonths).where(inArray(payrollMonths.payrollId, ids));
  const payIds = [...new Set(monthRows.map((m) => m.invoicePaymentId).filter((v): v is string => !!v))];
  const pays = payIds.length ? await db.select().from(employerPayments).where(inArray(employerPayments.id, payIds)) : [];

  const invoices = new Map<string, PayrollInvoiceDto>(
    pays.map((x) => {
      const r = raw(x.raw);
      return [x.id, {
        paymentId: x.id,
        number: x.invoiceNumber,
        totalMinor: x.amountMinor,
        status: manualInvoiceStatus(x.status),
        issuedAt: typeof r.issuedAt === "string" ? r.issuedAt : x.createdAt?.toISOString() ?? "",
        dueOn: typeof r.dueOn === "string" ? r.dueOn : "",
      }];
    }),
  );
  const byPayroll = new Map<string, Map<string, (typeof monthRows)[number]>>();
  for (const m of monthRows) {
    if (!byPayroll.has(m.payrollId)) byPayroll.set(m.payrollId, new Map());
    byPayroll.get(m.payrollId)!.set(m.month.slice(0, 10), m);
  }

  return rows.map(({ p, companyName, companyEmail, first, last, email }) => {
    const active = p.status !== "inactive";
    const end = active ? today : (istDay(p.deactivatedAt) ?? today);
    const rowsByMonth = byPayroll.get(p.id);
    const months: PayrollMonthDto[] = monthsBetween(p.startDate, end)
      .map((month, i) => {
        const r = rowsByMonth?.get(month) ?? null;
        return buildMonth(p, r, month, i + 1, today, (r?.invoicePaymentId && invoices.get(r.invoicePaymentId)) || null);
      })
      .reverse();
    const breakdown = monthlyBreakdown(p.annualCtcMinor, p.feeBps);
    const paid = months.find((m) => m.candidatePaidOn || m.salaryPaidMinor != null);
    return {
      id: p.id,
      status: active ? "active" : "inactive",
      employerId: p.employerId,
      employerName: companyName,
      employerEmail: companyEmail,
      candidateId: p.candidateId,
      candidateName: `${first} ${last}`.trim(),
      candidateEmail: email,
      currency: p.currency as PayrollCurrency,
      annualCtcMinor: p.annualCtcMinor,
      feeBps: p.feeBps,
      timesheetDay: p.timesheetDay,
      employerTransferDay: p.employerTransferDay,
      candidatePayoutDay: p.candidatePayoutDay,
      startDate: p.startDate,
      deactivatedAt: p.deactivatedAt?.toISOString() ?? null,
      deactivatedReason: p.deactivatedReason,
      createdAt: p.createdAt?.toISOString() ?? "",
      breakdown,
      tenure: active ? tenureOf(p.startDate, today) : completedTenure(p.startDate, end),
      lastSalaryPaid: paid ? { month: paid.month, amountMinor: paid.salaryPaidMinor ?? breakdown.salaryMinor, paidOn: paid.candidatePaidOn } : null,
      months,
    };
  });
}

/** Everything the Payroll screen shows: active and past engagements, the alert feed and the timesheet SLA counts. */
export async function loadPayrollOverview(today: string): Promise<PayrollOverview> {
  const all = await loadAll(getDb(), today);
  const active = all.filter((p) => p.status !== "inactive").sort((a, b) => a.employerName.localeCompare(b.employerName) || a.candidateName.localeCompare(b.candidateName));
  const past = all.filter((p) => p.status === "inactive").sort((a, b) => (b.deactivatedAt ?? "").localeCompare(a.deactivatedAt ?? ""));
  const sla = (list: PayrollDto[]) => summarizeSla(list.flatMap((p) => p.months));
  return {
    active,
    past,
    alerts: active.flatMap((p) => alertsFor(p, today)).sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
    sla: { active: sla(active), past: sla(past) },
    today,
  };
}

export async function loadPayroll(id: string, today: string): Promise<PayrollDto | null> {
  return (await loadAll(getDb(), today, id))[0] ?? null;
}
