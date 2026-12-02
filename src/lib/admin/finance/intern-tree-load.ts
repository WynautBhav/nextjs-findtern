import { and, eq, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { PRICING_DEFAULTS, bandIdForScore } from "@/lib/pricing-config";
import { getInternActivationFeeMinor } from "@/lib/platform-settings";
import { classifyStudent } from "@/lib/admin/billing/cohorts";
import { addMoney, NO_MONEY, type Money } from "@/lib/admin/billing/currency";
import { legacyFeeFlag } from "@/lib/admin/fee-flag";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";
import { RECEIVED_STATUSES } from "@/lib/admin/invoice-rows";
import { revenueMinorOf } from "@/lib/admin/revenue";
import { hiredWhere, inrMinorSql, isTestEmployer } from "@/lib/admin/scope";
import { orderRecordedFee } from "@/lib/billing-plan";
import { isPayrollFullTime, offerScore, parseOffer } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import type { TreeHire, TreeInput } from "./intern-tree.ts";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * The facts behind the Intern dashboard tree, from the DB: every intern's fee group (Billing's `classifyStudent`, the
 * same facts Billing and the admin dashboard read), every hire of a real company with its track, band and the money it
 * brought in, and stipends paid out per intern.
 */
export async function loadInternTreeInput(): Promise<TreeInput> {
  const db = getDb();
  const P = schema.employerPayments;
  const [users, onboarding, payments, memberships, feeSetting, hireRows, orders, links, stipends] = await Promise.all([
    db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, "intern")),
    db
      .select({ userId: schema.internOnboarding.userId, payment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'` })
      .from(schema.internOnboarding)
      .orderBy(...latestOnboardingOrder(schema.internOnboarding)),
    db
      .select({ internId: schema.internPayments.internId, status: schema.internPayments.status, gateway: schema.internPayments.gateway, amountMinor: schema.internPayments.amountMinor, currency: schema.internPayments.currency, raw: schema.internPayments.raw })
      .from(schema.internPayments),
    db
      .select({ userId: schema.collegeMemberships.userId, verifiedBy: schema.collegeMemberships.verifiedBy })
      .from(schema.collegeMemberships)
      .where(sql`${schema.collegeMemberships.leftAt} IS NULL`),
    getInternActivationFeeMinor().catch(() => NaN),
    db.execute<{ id: string; intern_id: string; employer_id: string; company_email: string | null; offer_details: unknown; currency: string | null }>(sql`
      SELECT p.id, p.intern_id, p.employer_id, e.company_email, p.offer_details, p.currency
      FROM proposals p LEFT JOIN employers e ON e.id = p.employer_id
      WHERE ${hiredWhere("p")}`),
    db.select({ id: P.id, status: P.status, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt }).from(P),
    db.select().from(schema.employerPaymentProposals),
    db
      .select({ internId: schema.internPayouts.internId, minor: sql<number>`coalesce(sum(${inrMinorSql(schema.internPayouts.amountMinor, schema.internPayouts.currency)}), 0)::bigint` })
      .from(schema.internPayouts)
      .where(and(eq(schema.internPayouts.kind, "stipend"), eq(schema.internPayouts.status, "paid")))
      .groupBy(schema.internPayouts.internId),
  ]);
  const fullFeeInrMinor = Number.isFinite(feeSetting) && feeSetting > 0 ? feeSetting : PRICING_DEFAULTS.activationFeeInrMinor;

  const flagOf = new Map<string, Record<string, unknown> | null>();
  for (const o of onboarding) if (!flagOf.has(o.userId)) flagOf.set(o.userId, o.payment);
  const payOf = new Map<string, typeof payments>();
  for (const p of payments) payOf.set(p.internId, [...(payOf.get(p.internId) ?? []), p]);
  const routeOf = new Map(memberships.map((m) => [m.userId, m.verifiedBy]));

  const students = users.map((u) => {
    const flag = flagOf.get(u.id) ?? null;
    const flagAmount = Number(obj(flag).finalAmountMinor ?? obj(flag).amountMinor ?? 0);
    return {
      id: u.id,
      cohort: classifyStudent({
        payments: (payOf.get(u.id) ?? []).map((p) => ({ status: p.status, gateway: p.gateway, amountMinor: p.amountMinor, currency: p.currency, raw: p.raw })),
        flagPaid: legacyFeeFlag({ payment: flag }),
        flagAmountMinor: Number.isFinite(flagAmount) ? flagAmount : 0,
        collegeRoute: routeOf.get(u.id) ?? null,
        fullFeeInrMinor,
      }),
    };
  });

  // Paid hire orders by the hires they name (link rows or the order's own notes; recordedFeeOf reads the notes).
  const paid = orders.filter((o) => RECEIVED_STATUSES.has(String(o.status).toLowerCase()) && obj(o.raw).kind !== MANUAL_INVOICE_KIND);
  const ordersOf = new Map<string, typeof paid>();
  const byId = new Map(paid.map((o) => [o.id, o]));
  for (const l of links) {
    const o = byId.get(l.paymentId);
    if (o) ordersOf.set(l.proposalId, [...(ordersOf.get(l.proposalId) ?? []), o]);
  }
  for (const o of paid) {
    const ids = obj(obj(o.raw).notes ?? obj(obj(o.raw).order).notes).proposalIds;
    for (const id of Array.isArray(ids) ? ids : []) {
      const list = ordersOf.get(String(id)) ?? [];
      if (!list.includes(o)) ordersOf.set(String(id), [...list, o]);
    }
  }
  // Paid payroll invoices by hire: what is left after the salary passed through is Findtern's fee.
  const payrollFeeOf = new Map<string, Money>();
  for (const o of orders) {
    if (obj(o.raw).kind !== MANUAL_INVOICE_KIND || String(o.status).toLowerCase() !== "paid") continue;
    const id = obj(o.raw).proposalId;
    if (typeof id === "string") payrollFeeOf.set(id, addMoney(payrollFeeOf.get(id) ?? NO_MONEY, revenueMinorOf(o), o.currency));
  }

  const hires: TreeHire[] = [];
  for (const h of hireRows.rows) {
    if (isTestEmployer({ id: h.employer_id, companyEmail: h.company_email })) continue;
    const offer = parseOffer(h.offer_details, h.currency);
    const track = isPayrollFullTime(offer) ? "payroll" : offer.fullTime !== null ? "fulltime" : "internship";
    const score = offerScore(h.offer_details);
    // The fee the first paid order recorded for this hire (as billing-plan's recordedFeeOf), in that order's currency.
    const first = (ordersOf.get(h.id) ?? [])
      .slice()
      .sort((a, b) => (a.paidAt?.getTime() ?? 0) - (b.paidAt?.getTime() ?? 0))
      .find((o) => orderRecordedFee(o.raw, h.id) !== null);
    hires.push({
      proposalId: h.id,
      internId: h.intern_id,
      track,
      band: track === "internship" && score !== null ? bandIdForScore(score) : null,
      fee: first ? addMoney(NO_MONEY, orderRecordedFee(first.raw, h.id), first.currency) : NO_MONEY,
      feeOnFile: first !== undefined,
      payrollFee: payrollFeeOf.get(h.id) ?? NO_MONEY,
    });
  }

  return { students, hires, stipendPaidInr: new Map(stipends.map((s) => [s.internId, Number(s.minor)])) };
}
