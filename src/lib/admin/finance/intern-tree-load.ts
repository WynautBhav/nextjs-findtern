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
import { orderHireFee } from "@/lib/billing-plan";
import { isPayrollFullTime, offerScore, parseOffer } from "@/lib/offer";
import { MANUAL_INVOICE_KIND } from "@/lib/payroll-invoice";
import { employerSide } from "@/lib/admin/stipend-dues";
import { phoneText } from "@/lib/admin/contacts";
import { settledOrders } from "@/lib/refund-accounting";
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
    db.select({ id: schema.users.id, firstName: schema.users.firstName, lastName: schema.users.lastName, email: schema.users.email, countryCode: schema.users.countryCode, phoneNumber: schema.users.phoneNumber, createdAt: schema.users.createdAt }).from(schema.users).where(eq(schema.users.role, "intern")),
    db
      .select({ userId: schema.internOnboarding.userId, payment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'`, score: sql<unknown>`${schema.internOnboarding.extraData}->'findternScore'` })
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
    db.execute<{ id: string; intern_id: string; employer_id: string; company_email: string | null; company_name: string | null; offer_details: unknown; currency: string | null; hired_at: string | Date | null }>(sql`
      SELECT p.id, p.intern_id, p.employer_id, e.company_email, e.company_name, p.offer_details, p.currency, (p.hired_at AT TIME ZONE 'UTC') AS hired_at
      FROM proposals p LEFT JOIN employers e ON e.id = p.employer_id
      WHERE ${hiredWhere("p")}`),
    db.select({ id: P.id, employerId: P.employerId, status: P.status, amountMinor: P.amountMinor, currency: P.currency, raw: P.raw, paidAt: P.paidAt }).from(P),
    db.select().from(schema.employerPaymentProposals),
    db
      .select({ internId: schema.internPayouts.internId, minor: sql<number>`coalesce(sum(${inrMinorSql(schema.internPayouts.amountMinor, schema.internPayouts.currency)}), 0)::bigint` })
      .from(schema.internPayouts)
      .where(and(eq(schema.internPayouts.kind, "stipend"), eq(schema.internPayouts.status, "paid")))
      .groupBy(schema.internPayouts.internId),
  ]);
  const fullFeeInrMinor = Number.isFinite(feeSetting) && feeSetting > 0 ? feeSetting : PRICING_DEFAULTS.activationFeeInrMinor;

  const flagOf = new Map<string, Record<string, unknown> | null>();
  const scoreOf = new Map<string, number>();
  for (const o of onboarding) {
    if (!flagOf.has(o.userId)) flagOf.set(o.userId, o.payment);
    const sc = Number(o.score);
    if (!scoreOf.has(o.userId) && o.score !== null && Number.isFinite(sc)) scoreOf.set(o.userId, sc);
  }
  const payOf = new Map<string, typeof payments>();
  for (const p of payments) payOf.set(p.internId, [...(payOf.get(p.internId) ?? []), p]);
  const routeOf = new Map(memberships.map((m) => [m.userId, m.verifiedBy]));

  const students = users.map((u) => {
    const flag = flagOf.get(u.id) ?? null;
    const flagAmount = Number(obj(flag).finalAmountMinor ?? obj(flag).amountMinor ?? 0);
    return {
      id: u.id,
      name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || "Candidate",
      email: u.email,
      phone: phoneText(u.countryCode, u.phoneNumber),
      signedUpAt: u.createdAt ? new Date(u.createdAt).toISOString() : null,
      cohort: classifyStudent({
        payments: (payOf.get(u.id) ?? []).map((p) => ({ status: p.status, gateway: p.gateway, amountMinor: p.amountMinor, currency: p.currency, raw: p.raw })),
        flagPaid: legacyFeeFlag({ payment: flag }),
        flagAmountMinor: Number.isFinite(flagAmount) ? flagAmount : 0,
        collegeRoute: routeOf.get(u.id) ?? null,
        fullFeeInrMinor,
      }),
    };
  });

  const moneyOf = hireMoney(orders, links);

  const hires: TreeHire[] = [];
  for (const h of hireRows.rows) {
    if (isTestEmployer({ id: h.employer_id, companyEmail: h.company_email })) continue;
    const offer = parseOffer(h.offer_details, h.currency);
    const track = isPayrollFullTime(offer) ? "payroll" : offer.fullTime !== null ? "fulltime" : "internship";
    // The band comes from the score the offer was priced on, else the candidate's current Findtern Score.
    const score = offerScore(h.offer_details) ?? scoreOf.get(h.intern_id) ?? null;
    const ft = offer.fullTime;
    const got = moneyOf({ id: h.id, employerId: h.employer_id, offer, hiredAt: h.hired_at, internship: track === "internship" });
    hires.push({
      proposalId: h.id,
      internId: h.intern_id,
      track,
      band: score !== null ? bandIdForScore(score) : null,
      fee: got.fee,
      feeOnFile: got.feeOnFile,
      payrollFee: got.payrollFee,
      score,
      company: h.company_name ?? "Company",
      role: offer.roleTitle,
      hiredAt: h.hired_at ? new Date(h.hired_at).toISOString() : null,
      channel: ft ? (ft.driveId || ft.feeRate ? "campus" : "standard") : null,
      feeRatePct: ft ? (ft.feeRate ? ft.feeRate * 100 : 8.33) : null,
      ctc: ft?.annualCtcMinor ? addMoney(NO_MONEY, ft.annualCtcMinor, offer.currency) : NO_MONEY,
      stipendReceived: got.stipend,
    });
  }

  return { students, hires, stipendPaidInr: new Map(stipends.map((s) => [s.internId, Number(s.minor)])) };
}

type OrderRow = { id: string; employerId: string; status: string; amountMinor: number; currency: string; raw: unknown; paidAt: Date | null };

/**
 * What one hire brought in, from the employer's orders: the fee the first paid order took for it (hiring fee, or a full-time
 * hire's consulting fee, in that order's currency), the stipend months the company paid (internship), and Findtern's fee on
 * its paid payroll invoices. One rule for the Intern and the Employers dashboards, so their money agrees.
 */
export function hireMoney(orders: readonly OrderRow[], links: readonly { paymentId: string; proposalId: string }[]) {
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
  return (h: { id: string; employerId: string; offer: ReturnType<typeof parseOffer>; hiredAt: string | Date | null; internship: boolean }) => {
    const ft = h.offer.fullTime;
    const first = (ordersOf.get(h.id) ?? [])
      .slice()
      .sort((a, b) => (a.paidAt?.getTime() ?? 0) - (b.paidAt?.getTime() ?? 0))
      .find((o) => orderHireFee(o.raw, h.id, ft) !== null);
    const side = h.internship ? employerSide(h.id, h.offer, settledOrders(orders.filter((o) => o.employerId === h.employerId)), h.hiredAt) : null;
    return {
      fee: first ? addMoney(NO_MONEY, orderHireFee(first.raw, h.id, ft), first.currency) : NO_MONEY,
      feeOnFile: first !== undefined,
      payrollFee: payrollFeeOf.get(h.id) ?? NO_MONEY,
      stipend: side ? addMoney(NO_MONEY, side.paidInFull ? side.totalMinor : side.monthlyMinor * side.paidMonths, side.currency) : NO_MONEY,
    };
  };
}
