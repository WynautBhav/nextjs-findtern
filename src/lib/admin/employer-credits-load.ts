import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { employerRefundLedger } from "@/lib/admin/employer-refunds";
import { creditLabel } from "@/lib/employer-credit";

/** One timesheet surplus as the admin Billing > Employer panel lists it. Admin only: it names the intern. */
export type SurplusRow = {
  id: string;
  status: "pending" | "rolled_over";
  employerId: string;
  companyName: string;
  internId: string;
  internName: string;
  month: string;
  monthIndex: number;
  hoursPaid: number;
  hoursWorked: number;
  currency: "INR" | "USD";
  amountMinor: number;
  gstMinor: number;
  createdAt: string | null;
};

/** Surpluses waiting for a decision, and rolled-over credit not yet used on a payment. */
export async function loadSurplusCredits(): Promise<SurplusRow[]> {
  const c = schema.employerCredits;
  const rows = await getDb()
    .select({
      id: c.id,
      status: c.status,
      employerId: c.employerId,
      companyName: schema.employers.companyName,
      internId: schema.proposals.internId,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      monthStart: c.monthStart,
      monthIndex: c.monthIndex,
      hoursPaid: c.hoursPaid,
      hoursWorked: c.hoursWorked,
      currency: c.currency,
      amountMinor: c.amountMinor,
      gstMinor: c.gstMinor,
      createdAt: c.createdAt,
    })
    .from(c)
    .leftJoin(schema.employers, eq(schema.employers.id, c.employerId))
    .leftJoin(schema.proposals, eq(schema.proposals.id, c.proposalId))
    .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
    .where(or(eq(c.status, "pending"), and(eq(c.status, "rolled_over"), isNull(c.appliedPaymentId))))
    .orderBy(desc(c.createdAt))
    .limit(500);
  return rows.map((r) => ({
    id: r.id,
    status: r.status === "pending" ? "pending" : "rolled_over",
    employerId: r.employerId,
    companyName: r.companyName || "Unknown employer",
    internId: r.internId ?? "",
    internName: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "Candidate",
    month: `${creditLabel(r.monthStart).replace(/^Credit from /, "").replace(/^Credit$/, "")}${r.monthStart ? " · " : ""}Month ${r.monthIndex}`,
    monthIndex: r.monthIndex,
    hoursPaid: Number(r.hoursPaid),
    hoursWorked: Number(r.hoursWorked),
    currency: r.currency === "USD" ? "USD" : "INR",
    amountMinor: r.amountMinor,
    gstMinor: r.gstMinor,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  }));
}

/** Every employer order carrying a refund, through the shared ledger (employer-refunds.ts). */
export async function loadEmployerRefunds() {
  const p = schema.employerPayments;
  const orders = await getDb()
    .select({ id: p.id, orderId: p.orderId, employerId: p.employerId, companyName: schema.employers.companyName, currency: p.currency, amountMinor: p.amountMinor, status: p.status, raw: p.raw })
    .from(p)
    .leftJoin(schema.employers, eq(schema.employers.id, p.employerId))
    .where(and(inArray(p.status, ["paid", "refunded", "partially_refunded"]), sql`jsonb_typeof(${p.raw}->'refunds') = 'array'`));
  return employerRefundLedger(orders.map((o) => ({ ...o, currency: o.currency || "INR" })));
}
