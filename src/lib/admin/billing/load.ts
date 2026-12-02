import { eq, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { PRICING_DEFAULTS } from "@/lib/pricing-config";
import { getInternActivationFeeMinor } from "@/lib/platform-settings";
import { seatInvoiceState } from "@/lib/college/seat-invoice";
import { collegeMoneySummary } from "@/lib/admin/college-orders";
import { formatMoney } from "@/lib/format";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import { loadOrders } from "@/lib/admin/employer-orders-load";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";
import { legacyFeeFlag } from "@/lib/admin/fee-flag";
import { gatewayLabel, gstOfRow, hasTaxInvoice, promoAuditOfRow } from "@/lib/admin/invoice-rows";
import { gstOf } from "@/lib/admin/gst-split";
import { auditLine, promoAudit } from "@/lib/admin/payment-audit";
import { frozenAddress } from "@/lib/gst";
import { paymentPromo } from "@/lib/admin/payment-promo";
import { isMoneyReceived, isReceipt, istDayKey, istMonthKeys } from "@/lib/admin/revenue";
import { isTestEmployer } from "@/lib/admin/scope";
import { payoutKindLabel } from "@/lib/admin/payout-kind";

import {
  BATCH_COHORTS, BATCH_COHORT_LABEL, ORDER_COHORTS, ORDER_COHORT_LABEL, STUDENT_COHORTS, STUDENT_COHORT_LABEL,
  classifyBatch, classifyOrder, classifyStudent, studentSettled, type StudentFacts,
} from "./cohorts";
import { inrRow } from "@/lib/admin/finance/candidate-money";
import { addMoney, consolidateInr, NO_MONEY, sumMoney, type Money } from "./currency";
import { discountPct, monthlyFlow, promoUsage, rankBy } from "./insights";
import { isManualPayout, istHm } from "./stipend";
import type { BillingInsights, BillingRecord, PromoSeries, BillingSummary, BillingTab, InvoiceLink, Kpi, Slice } from "./types";

/**
 * Billing, read side. Every figure and every list line is computed from the same rows here, so a KPI, its chart slice
 * and the list it opens cannot disagree. `buildTab` returns the summary and every drill-down list of a tab; the page
 * uses the summary, the records API one list. Everything reads existing tables (no new ones); nothing writes.
 *
 * shortcut: loads each tab's rows whole and slices pages in memory, upgrade to SQL aggregates + LIMIT once a tab holds
 * well over ~50k rows.
 */

type Built = { summary: BillingSummary; views: Map<string, { title: string; rows: BillingRecord[] }> };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const fullName = (u: { firstName: string | null; lastName: string | null } | undefined) => `${u?.firstName ?? ""} ${u?.lastName ?? ""}`.trim() || "Candidate";
const when = (r: BillingRecord) => (r.at ? Date.parse(r.at) : 0);
const newestFirst = (a: BillingRecord, b: BillingRecord) => when(b) - when(a);
const m = (amountMinor: number | null | undefined, currency: string | null | undefined): Money => addMoney(NO_MONEY, amountMinor, currency);
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
const count = (n: number): Kpi["value"] => ({ kind: "count", n });
const moneyValue = (money: Money): Kpi["value"] => ({ kind: "money", money });
const ymd = (d: Date | null | undefined) => istDayKey(d ?? null);

function blank(over: Partial<BillingRecord> & Pick<BillingRecord, "id" | "title">): BillingRecord {
  return { subtitle: "", tag: "", status: "", money: null, at: null, note: "", invoice: null, manual: null, ...over };
}

/** The last twelve India months, oldest first: the window every money-in / money-out chart draws. */
const flowMonths = () => istMonthKeys(new Date(), 12);

/** The payments that came in as dollars: the "usd" list and its total, from the same rows as the received figures. */
function usdPart(rows: BillingRecord[]) {
  const list = rows.filter((r) => (r.money?.usd ?? 0) > 0).map((r) => ({ ...r, money: { inr: 0, usd: r.money?.usd ?? 0 } }));
  const money = list.reduce((acc, r) => sumMoney(acc, r.money), NO_MONEY);
  return { info: { money, count: list.length, view: "usd" }, view: ["usd", "Payments received in USD", list] as [string, string, BillingRecord[]] };
}

function promoSeries(key: string, label: string, unit: string, u: ReturnType<typeof promoUsage>): PromoSeries {
  return { key, label, unit, total: u.total, avgPct: u.avgPct, distinctCodes: u.distinctCodes, bands: u.bands, codes: u.codes };
}

function viewMap(entries: [string, string, BillingRecord[]][]) {
  return new Map(entries.map(([key, title, rows]) => [key, { title, rows: rows.slice().sort(newestFirst) }]));
}

// ===================================================================== Intern

export async function buildIntern(): Promise<Built> {
  const db = getDb();
  const [users, onboarding, payments, memberships, colleges, payouts, feeSetting] = await Promise.all([
    db.select({ id: schema.users.id, firstName: schema.users.firstName, lastName: schema.users.lastName, email: schema.users.email, createdAt: schema.users.createdAt }).from(schema.users).where(eq(schema.users.role, "intern")),
    db.select({ userId: schema.internOnboarding.userId, payment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'`, state: schema.internOnboarding.state, pinCode: schema.internOnboarding.pinCode }).from(schema.internOnboarding).orderBy(...latestOnboardingOrder(schema.internOnboarding)),
    db.select().from(schema.internPayments),
    db.select({ userId: schema.collegeMemberships.userId, collegeId: schema.collegeMemberships.collegeId, verifiedBy: schema.collegeMemberships.verifiedBy }).from(schema.collegeMemberships).where(sql`${schema.collegeMemberships.leftAt} IS NULL`),
    db.select({ id: schema.colleges.id, name: schema.colleges.name }).from(schema.colleges),
    db.select().from(schema.internPayouts).then((rows) => rows.map(inrRow)), // stipends and bonuses are ₹ only
    getInternActivationFeeMinor().catch(() => NaN),
  ]);
  const fullFeeInrMinor = Number.isFinite(feeSetting) && feeSetting > 0 ? feeSetting : PRICING_DEFAULTS.activationFeeInrMinor;

  const userOf = new Map(users.map((u) => [u.id, u]));
  const flagOf = new Map<string, Record<string, unknown> | null>();
  const addressOf = new Map<string, { state: string | null; pincode: string | null }>();
  for (const o of onboarding) if (!flagOf.has(o.userId)) { flagOf.set(o.userId, o.payment); addressOf.set(o.userId, { state: o.state, pincode: o.pinCode }); }
  const payOf = new Map<string, typeof payments>();
  for (const p of payments) payOf.set(p.internId, [...(payOf.get(p.internId) ?? []), p]);
  const collegeName = new Map(colleges.map((c) => [c.id, c.name]));
  const routeOf = new Map(memberships.map((x) => [x.userId, x]));

  const students = users.map((u) => {
    const rows = payOf.get(u.id) ?? [];
    const flag = flagOf.get(u.id) ?? null;
    const flagPaid = legacyFeeFlag({ payment: flag });
    const flagAmount = Number((flag as { finalAmountMinor?: unknown; amountMinor?: unknown } | null)?.finalAmountMinor ?? (flag as { amountMinor?: unknown } | null)?.amountMinor ?? 0);
    const facts: StudentFacts = {
      payments: rows.map((p) => ({ status: p.status, gateway: p.gateway, amountMinor: p.amountMinor, currency: p.currency, raw: p.raw })),
      flagPaid,
      flagAmountMinor: Number.isFinite(flagAmount) ? flagAmount : 0,
      collegeRoute: routeOf.get(u.id)?.verifiedBy ?? null,
      fullFeeInrMinor,
    };
    const paidRows = rows.filter((p) => p.status === "paid");
    const received = paidRows.filter(isMoneyReceived).reduce((acc, p) => addMoney(acc, p.amountMinor, p.currency), NO_MONEY);
    return { u, rows, paidRows, facts, cohort: classifyStudent(facts), settled: studentSettled(facts), received };
  });

  const studentRecord = (s: (typeof students)[number]): BillingRecord => {
    const latestPaid = s.paidRows.filter((p) => p.amountMinor > 0).sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0))[0];
    const college = routeOf.get(s.u.id);
    return blank({
      id: s.u.id,
      title: fullName(s.u),
      subtitle: s.u.email,
      tag: STUDENT_COHORT_LABEL[s.cohort],
      status: s.settled ? "paid" : "unpaid",
      money: s.received.inr || s.received.usd ? s.received : null,
      at: iso(s.u.createdAt),
      note: [`ID ${s.u.id}`, college && s.cohort === "college" ? `via ${collegeName.get(college.collegeId) ?? "a college"}${college.verifiedBy ? ` (${college.verifiedBy})` : ""}` : "", s.rows.some((p) => p.status === "created") && !s.settled ? "Checkout opened, not completed" : ""].filter(Boolean).join(" · "),
      invoice: latestPaid && latestPaid.invoiceNumber ? { kind: "intern", id: latestPaid.id } : null,
    });
  };

  const paymentRecord = (p: (typeof payments)[number]): BillingRecord => {
    const u = userOf.get(p.internId);
    const facts = paymentPromo(p.raw, undefined, p.amountMinor);
    const promo = facts.code;
    const cur = p.currency === "USD" ? "USD" : "INR";
    return blank({
      id: p.id,
      title: fullName(u),
      subtitle: u?.email ?? "-",
      // GST on the state frozen on the payment (the profile fills old rows), and the promo audit: the same split every payment view uses.
      audit: auditLine(gstOf(p.amountMinor, cur, frozenAddress(p.raw, addressOf.get(p.internId) ?? {})), promoAudit({ code: promo, discountMinor: facts.discountMinor, amountMinor: p.amountMinor, collegePromo: (p.raw as { collegePromo?: unknown } | null)?.collegePromo === true }), (n) => formatMoney(n, cur, { zeroLabel: false })),
      tag: typeof promo === "string" && promo ? `Promo ${promo}` : gatewayLabel(p.gateway),
      status: p.status,
      money: m(p.amountMinor, p.currency),
      at: iso(p.paidAt ?? p.createdAt),
      note: [p.invoiceNumber ? `Invoice ${p.invoiceNumber}` : "", `Order ${p.orderId}`, p.paymentId ? `Payment ${p.paymentId}` : ""].filter(Boolean).join(" · "),
      invoice: p.invoiceNumber && p.amountMinor > 0 && p.status === "paid" ? { kind: "intern", id: p.id } : { reason: "No invoice: nothing was charged or no number was issued" },
    });
  };

  const stipends = payouts.filter((p) => p.status === "paid" && p.kind === "stipend");
  // Completion bonuses and payroll salary are paid out too: the All tab's "Total paid out" counts them, as receivables-load does.
  const bonuses = payouts.filter((p) => p.status === "paid" && p.kind === "completion_bonus");
  const payroll = payouts.filter((p) => p.status === "paid" && p.kind === "payroll");
  const payoutRecord = (p: (typeof payouts)[number]): BillingRecord => {
    const u = userOf.get(p.internId);
    const raw = (p.raw ?? {}) as { paymentId?: unknown; opsNote?: unknown };
    const manual = isManualPayout(p.raw);
    return blank({
      id: p.id,
      title: fullName(u),
      subtitle: u?.email ?? "-",
      tag: manual ? "Logged by hand" : payoutKindLabel(p.kind),
      status: p.status,
      money: m(p.amountMinor, p.currency),
      at: iso(p.paidAt ?? p.createdAt),
      note: [p.referenceId ? `Ref ${p.referenceId}` : "", typeof raw.paymentId === "string" ? `Payment ${raw.paymentId}` : "", `Payout ${p.id}`].filter(Boolean).join(" · "),
      invoice: p.status === "paid" ? { kind: "payout", id: p.id } : { reason: "No payment advice until it is paid" },
      manual: manual
        ? { id: p.id, internId: p.internId, amountMinor: p.amountMinor, currency: p.currency === "USD" ? "USD" : "INR", referenceId: p.referenceId ?? "", paymentId: typeof raw.paymentId === "string" ? raw.paymentId : "", paidOn: ymd(p.paidAt) ?? "", paidTime: p.paidAt ? istHm(p.paidAt) : "12:00", notes: typeof raw.opsNote === "string" ? raw.opsNote : "" }
        : null,
    });
  };

  const received = payments.filter((p) => p.status === "paid" && isReceipt(p));
  const revenue = received.reduce((acc, p) => addMoney(acc, p.amountMinor, p.currency), NO_MONEY);
  const stipendMoney = stipends.reduce((acc, p) => addMoney(acc, p.amountMinor, p.currency), NO_MONEY);
  const paidCount = students.filter((s) => s.settled).length;
  const pendingCount = students.length - paidCount;
  const opened = students.filter((s) => !s.settled && s.rows.some((p) => p.status === "created")).length;
  const manualCount = stipends.filter((p) => isManualPayout(p.raw)).length;

  const records = students.map(studentRecord);
  const byCohort = (c: string) => students.filter((s) => s.cohort === c);
  const slices: Slice[] = STUDENT_COHORTS.map((c) => {
    const list = byCohort(c);
    const money = list.reduce((acc, s) => sumMoney(acc, s.received), NO_MONEY);
    return { key: c, label: STUDENT_COHORT_LABEL[c], count: list.length, money: c === "unpaid" ? null : money, weight: list.length, view: `cohort:${c}` };
  });

  const receivedRecords = received.map(paymentRecord);
  const flow = monthlyFlow(receivedRecords, [...stipends, ...bonuses, ...payroll].map(payoutRecord), flowMonths());
  const routes = rankBy(receivedRecords, (r) => r.tag, (r) => r.tag);
  const reached = students.filter((s) => s.settled || s.rows.length > 0);
  // One use per student: their latest paid payment that carried a code.
  const studentPromos = students.flatMap((s) => {
    const used = s.paidRows
      .map((p) => ({ p, promo: paymentPromo(p.raw, undefined, p.amountMinor) }))
      .filter((x) => x.promo.code)
      .sort((a, b) => (b.p.paidAt?.getTime() ?? 0) - (a.p.paidAt?.getTime() ?? 0))[0];
    if (!used?.promo.code) return [];
    const pct = discountPct(used.promo.discountMinor, used.p.amountMinor);
    return [{ pct, code: used.promo.code, record: { ...studentRecord(s), tag: `Promo ${used.promo.code} · ${Math.round(pct)}% off` } }];
  });
  const promoUse = promoUsage(studentPromos, "s:");
  const usdOf = usdPart(receivedRecords);
  const insights: BillingInsights = {
    usd: usdOf.info,
    promos: [promoSeries("students", "Students", "student", promoUse)],
    flow: { inLabel: "Fees received", outLabel: "Stipends, bonuses and payroll paid", months: flow.points, approx: flow.approx, note: "" },
    funnel: {
      title: "From sign-up to paid",
      caption: "Each step is a subset of the one before it.",
      steps: [
        { label: "Signed up", n: students.length, view: "signed_up" },
        { label: "Reached payment", n: reached.length, view: "reached" },
        { label: "Paid or settled", n: paidCount, view: "paid_students" },
      ],
    },
    balance: null,
    ranking: { title: "Payment routes", caption: "Money received, by gateway or promo code", rows: routes.rows, groups: routes.groups, allView: "revenue", approx: routes.approx },
  };

  const views = viewMap([
    ...flow.views,
    ...routes.views,
    ...promoUse.views,
    usdOf.view,
    ["reached", "Students who reached payment", reached.map(studentRecord)],
    ["signed_up", "All signed-up students", records],
    ["paid_students", "Paid students", students.filter((s) => s.settled).map(studentRecord)],
    ["pending_students", "Students who have not paid", students.filter((s) => !s.settled).map(studentRecord)],
    ["revenue", "Payments received from students", received.map(paymentRecord)],
    ["stipends", "Stipends paid to candidates", stipends.map(payoutRecord)],
    ["bonuses", "Completion bonuses paid to candidates", bonuses.map(payoutRecord)],
    ["payroll", "Payroll salary paid to candidates", payroll.map(payoutRecord)],
    ...STUDENT_COHORTS.map((c): [string, string, BillingRecord[]] => [`cohort:${c}`, STUDENT_COHORT_LABEL[c], byCohort(c).map(studentRecord)]),
  ]);

  const summary: BillingSummary = {
    tab: "intern",
    insights,
    kpis: [
      { label: "Signed-up students", value: count(students.length), hint: "Every student account", view: "signed_up" },
      { label: "Paid students", value: count(paidCount), hint: "Fee settled: paid, waived or college-covered", view: "paid_students" },
      { label: "Pending payments", value: count(pendingCount), hint: opened ? `${plural(opened, "student")} opened checkout` : "Students who have not paid", view: "pending_students" },
      { label: "Revenue from students", value: moneyValue(revenue), hint: `${plural(received.length, "payment")} received, gross`, view: "revenue" },
      { label: "Stipends paid out", value: moneyValue(stipendMoney), hint: `${plural(stipends.length, "payout")}${manualCount ? `, ${manualCount} logged by hand` : ""}`, view: "stipends" },
    ],
    chart: { title: "How students paid", caption: "Every signed-up student is in exactly one slice.", total: students.length, unit: "students", slices },
    notes: [
      `Full paid: paid the standard activation fee (${(fullFeeInrMinor / 100).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 })}, from Pricing and fees) or more. Promo / discounted: paid something, but less. 100% waived: fee settled with ₹0 received.`,
      "College-sourced: brought in or covered by a college or placement officer (drive code, TPO, college code). It wins over the other paid slices.",
      "Not paid yet: students whose fee is not settled. Revenue counts money received only (waived, college-covered and marked-paid rows add ₹0).",
    ],
    fullFeeInrMinor,
  };
  return { summary, views };
}

// ===================================================================== Employer

export async function buildEmployer(): Promise<Built> {
  const db = getDb();
  const [{ rows: orders, uncounted }, employers, subs] = await Promise.all([
    loadOrders(),
    db.select({ id: schema.employers.id, name: schema.employers.companyName, email: schema.employers.companyEmail }).from(schema.employers),
    loadSubscriptionRows().catch(() => ({ rows: [], enabled: false })),
  ]);
  const real = orders.filter((o) => !uncounted.has(o.id));
  const realEmployers = employers.filter((e) => !isTestEmployer({ id: e.id, companyEmail: e.email }));
  const cohortOf = (o: (typeof real)[number]) => classifyOrder({ status: o.status, refundedMinor: o.refundedMinor ?? 0, waived: o.gateway === "promo_full_waiver" || o.amountMinor === 0, discountMinor: o.discountMinor ?? 0, promoCode: o.promoCode ?? null });
  const moneyIn = (o: (typeof real)[number]) => o.status === "paid" && isReceipt(o);

  const orderRecord = (o: (typeof real)[number]): BillingRecord => {
    const invoice: InvoiceLink = hasTaxInvoice(o) && (o.displayNumber || o.invoiceNumber) ? { kind: "employer", id: o.id } : { reason: o.status !== "paid" ? "No invoice: not paid" : "No invoice: nothing was charged" };
    return blank({
      id: o.id,
      title: o.partyName,
      subtitle: o.partyEmail,
      tag: ORDER_COHORT_LABEL[cohortOf(o)],
      audit: auditLine(gstOfRow(o), promoAuditOfRow(o), (n) => formatMoney(n, o.currency === "USD" ? "USD" : "INR", { zeroLabel: false })),
      status: o.status,
      money: m(o.amountMinor, o.currency),
      at: o.paidAt ?? o.createdAt,
      note: [o.displayNumber ?? o.invoiceNumber ? `Invoice ${o.displayNumber ?? o.invoiceNumber}` : "", `Order ${o.orderId}`, o.paymentId ? `Payment ${o.paymentId}` : "", o.promoCode ? `Promo ${o.promoCode}` : "", o.interns ?? ""].filter(Boolean).join(" · "),
      invoice,
    });
  };

  const paidOrders = real.filter(moneyIn);
  const revenue = paidOrders.reduce((acc, o) => addMoney(acc, o.amountMinor, o.currency), NO_MONEY);
  const refunded = real.filter((o) => (o.refundedMinor ?? 0) > 0);
  const refundedMoney = refunded.reduce((acc, o) => addMoney(acc, o.refundedMinor, o.currency), NO_MONEY);
  const unpaid = real.filter((o) => o.status !== "paid");
  const payingIds = new Set(paidOrders.map((o) => o.partyId));

  const employerRecord = (e: (typeof realEmployers)[number]): BillingRecord => {
    const mine = real.filter((o) => o.partyId === e.id);
    const paidMoney = mine.filter(moneyIn).reduce((acc, o) => addMoney(acc, o.amountMinor, o.currency), NO_MONEY);
    return blank({ id: e.id, title: e.name || "Unknown employer", subtitle: e.email ?? "-", tag: plural(mine.length, "order"), status: payingIds.has(e.id) ? "paid" : "unpaid", money: paidMoney.inr || paidMoney.usd ? paidMoney : null, at: mine.map((o) => o.paidAt ?? o.createdAt).filter(Boolean).sort().pop() ?? null, note: `ID ${e.id}` });
  };
  const subRows = subs.rows.filter((r) => (r.status === "active" || r.status === "expiring") && !isTestEmployer({ id: r.employerId, companyEmail: r.email }));
  const subRecord = (r: (typeof subRows)[number]): BillingRecord =>
    blank({ id: r.employerId, title: r.company, subtitle: r.email, tag: r.source === "manual" ? "Manual grant" : r.source === "promo" ? "Promo code" : "Paid", status: r.status, money: r.amountMinor ? m(r.amountMinor, r.currency) : null, at: r.endsAt, note: [r.orderRef ? `Order ${r.orderRef}` : "", r.endsAt ? `Ends ${r.endsAt.slice(0, 10)}` : ""].filter(Boolean).join(" · "), invoice: r.paymentRowId ? { kind: "employer", id: r.paymentRowId } : null });

  const slices: Slice[] = ORDER_COHORTS.map((c) => {
    const list = real.filter((o) => cohortOf(o) === c);
    const money = list.reduce((acc, o) => (moneyIn(o) ? addMoney(acc, o.amountMinor, o.currency) : acc), NO_MONEY);
    return { key: c, label: ORDER_COHORT_LABEL[c], count: list.length, money: c === "unpaid" ? null : money, weight: list.length, view: `order:${c}` };
  });

  const paidRecords = paidOrders.map(orderRecord);
  // The amount that went back, not the order amount. shortcut: dated by the order's payment, since refunds carry no date of their own here.
  const refundRecords = refunded.map((o) => ({ ...orderRecord(o), id: `refund:${o.id}`, money: m(o.refundedMinor, o.currency) }));
  const flow = monthlyFlow(paidRecords, refundRecords, flowMonths());
  const top = rankBy(paidRecords, (r) => r.subtitle || r.title, (r) => r.title);
  const orderedIds = new Set(real.map((o) => o.partyId));
  // One use per paid order that carried a code.
  const orderPromos = real
    .filter((o) => o.status === "paid" && o.promoCode)
    .map((o) => {
      const pct = discountPct(o.discountMinor ?? 0, o.amountMinor);
      return { pct, code: o.promoCode as string, record: { ...orderRecord(o), tag: `Promo ${o.promoCode} · ${Math.round(pct)}% off` } };
    });
  const promoUse = promoUsage(orderPromos, "e:");
  const usdOf = usdPart(paidRecords);
  const ordered = realEmployers.filter((e) => orderedIds.has(e.id));
  const paying = realEmployers.filter((e) => payingIds.has(e.id));
  const insights: BillingInsights = {
    usd: usdOf.info,
    promos: [promoSeries("employers", "Employer orders", "order", promoUse)],
    flow: { inLabel: "Orders paid", outLabel: "Refunded", months: flow.points, approx: flow.approx, note: "Refunds are shown in the month the order was paid." },
    funnel: {
      title: "From sign-up to paying",
      caption: "Real employers only; each step is a subset of the one before it.",
      steps: [
        { label: "Employers", n: realEmployers.length, view: "employers" },
        { label: "Placed an order", n: ordered.length, view: "ordered" },
        { label: "Paid an order", n: paying.length, view: "paying" },
      ],
    },
    balance: null,
    ranking: { title: "Top paying employers", caption: "By money received from paid orders", rows: top.rows, groups: top.groups, allView: "paying", approx: top.approx },
  };

  const views = viewMap([
    ...flow.views,
    ...top.views,
    ...promoUse.views,
    usdOf.view,
    ["ordered", "Employers who placed an order", ordered.map(employerRecord)],
    ["refund_money", "Money refunded to employers", refundRecords],
    ["employers", "All employers", realEmployers.map(employerRecord)],
    ["paying", "Employers who have paid", paying.map(employerRecord)],
    ["revenue", "Employer payments received", paidOrders.map(orderRecord)],
    ["unpaid", "Orders not paid", unpaid.map(orderRecord)],
    ["refunded", "Refunded orders", refunded.map(orderRecord)],
    ["subscriptions", "Active Findtern Pro subscriptions", subRows.map(subRecord)],
    ...ORDER_COHORTS.map((c): [string, string, BillingRecord[]] => [`order:${c}`, ORDER_COHORT_LABEL[c], real.filter((o) => cohortOf(o) === c).map(orderRecord)]),
  ]);

  const summary: BillingSummary = {
    tab: "employer",
    insights,
    kpis: [
      { label: "Employers", value: count(realEmployers.length), hint: "Real companies; test employers left out", view: "employers" },
      { label: "Paying employers", value: count(payingIds.size), hint: "Paid at least one order", view: "paying" },
      { label: "Revenue from employers", value: moneyValue(revenue), hint: `${plural(paidOrders.length, "order")} paid, gross`, view: "revenue" },
      { label: "Orders not paid", value: count(unpaid.length), hint: "Checkout opened or failed", view: "unpaid" },
      { label: "Refunded", value: moneyValue(refundedMoney), hint: `${plural(refunded.length, "order")} with money back`, view: "refunded" },
      { label: "Pro subscriptions", value: count(subRows.length), hint: "Active or expiring", view: "subscriptions" },
    ],
    chart: { title: "How employer orders were settled", caption: "Every employer order is in exactly one slice.", total: real.length, unit: "orders", slices },
    notes: [
      "Refunded: some money went back. 100% waived: a full-waiver code. Promo / discounted: paid with a code. Paid in full: no code. Not paid: checkout opened or failed.",
      "Payroll invoices for full-time hires abroad are not checkout orders: they are under Invoices and not counted here.",
    ],
  };
  return { summary, views };
}

// ===================================================================== College

export async function buildCollege(): Promise<Built> {
  const db = getDb();
  const [batches, colleges, collegePayouts, driveOrders] = await Promise.all([
    db.select().from(schema.collegeSeatBatches),
    db.select({ id: schema.colleges.id, name: schema.colleges.name, city: schema.colleges.city, isPartner: schema.colleges.isPartner, isActive: schema.colleges.isActive, gstin: schema.colleges.gstin, state: schema.colleges.state }).from(schema.colleges),
    db.select().from(schema.collegePayouts),
    db.select().from(schema.collegeDriveOrders),
  ]);
  const nameOf = new Map(colleges.map((c) => [c.id, c.name]));
  const buyerOf = new Map(colleges.map((c) => [c.id, { gstin: c.gstin, state: c.state, country: "India" }]));
  const paid = batches.filter((b) => b.status === "paid" && b.amountMinor > 0);
  const seatPurchases = batches.filter((b) => classifyBatch(b) === "seats");
  const pending = batches.filter((b) => classifyBatch(b) === "pending");
  const revenue = paid.reduce((acc, b) => addMoney(acc, b.amountMinor, "INR"), NO_MONEY);
  const paidOutRows = collegePayouts.filter((p) => p.status === "paid");
  const paidOut = paidOutRows.reduce((acc, p) => addMoney(acc, p.amountMinor, "INR"), NO_MONEY);
  const partners = colleges.filter((c) => c.isPartner && c.isActive);

  const batchRecord = (b: (typeof batches)[number]): BillingRecord => {
    const state = seatInvoiceState(b);
    return blank({
      id: b.id,
      title: nameOf.get(b.collegeId) ?? "College",
      subtitle: `${b.seats.toLocaleString("en-IN")} seats${b.method ? ` · ${b.method}` : ""}`,
      tag: BATCH_COHORT_LABEL[classifyBatch(b)],
      audit: auditLine(gstOf(b.amountMinor, "INR", buyerOf.get(b.collegeId)), null, (n) => formatMoney(n, "INR", { zeroLabel: false })),
      status: b.status,
      money: m(b.amountMinor, "INR"),
      at: iso(b.paidAt ?? b.createdAt),
      note: [b.invoiceNumber ? `Invoice ${b.invoiceNumber}` : "", b.referenceId ? `Ref ${b.referenceId}` : "", `Batch ${b.id}`].filter(Boolean).join(" · "),
      invoice: state === "serial" ? { kind: "college", id: b.id } : { reason: state === "pending" ? "Invoice not issued yet" : state === "covered" ? "Covered by college credit: no invoice" : "No invoice: not paid" },
    });
  };
  const collegeRecord = (c: (typeof colleges)[number]): BillingRecord => {
    const mine = paid.filter((b) => b.collegeId === c.id);
    // The same per-college money as the college's own page (collegeMoneySummary), so the columns and that page cannot disagree.
    const sum = collegeMoneySummary({ batches, orders: driveOrders, collegeId: c.id, college: { name: c.name, gstin: null, city: c.city, state: null, tpoEmail: null } });
    const n = (v: number) => v.toLocaleString("en-IN");
    return blank({
      id: c.id, title: c.name, subtitle: c.city ?? "-", tag: plural(mine.length, "paid batch", "paid batches"), status: c.isActive ? "active" : "inactive",
      money: m(sum.paidMinor, "INR"), note: `ID ${c.id}`,
      cells: [
        { label: "Seats bought", value: n(sum.seatsBought) },
        { label: "Issued", value: n(sum.seatsIssued) },
        { label: "Redeemed", value: n(sum.seatsRedeemed) },
        { label: "Pending", value: formatMoney(sum.pendingMinor, "INR", { zeroLabel: false }) },
      ],
    });
  };
  const payoutRecord = (p: (typeof collegePayouts)[number]): BillingRecord =>
    blank({ id: p.id, title: nameOf.get(p.collegeId) ?? "College", subtitle: "Incentive withdrawal", tag: "Paid out", status: p.status, money: m(p.amountMinor, "INR"), at: iso(p.paidAt ?? p.createdAt), note: [p.referenceId ? `Ref ${p.referenceId}` : "", `Payout ${p.id}`].filter(Boolean).join(" · ") });

  const slices: Slice[] = BATCH_COHORTS.map((c) => {
    const list = batches.filter((b) => classifyBatch(b) === c);
    const money = list.reduce((acc, b) => (b.status === "paid" ? addMoney(acc, b.amountMinor, "INR") : acc), NO_MONEY);
    return { key: c, label: BATCH_COHORT_LABEL[c], count: list.length, money: c === "pending" || c === "void" ? null : money, weight: list.length, view: `batch:${c}` };
  });
  const pendingMoney = pending.reduce((acc, b) => addMoney(acc, b.amountMinor, "INR"), NO_MONEY);

  const paidBatchRecords = paid.map(batchRecord);
  const flow = monthlyFlow(paidBatchRecords, paidOutRows.map(payoutRecord), flowMonths());
  const top = rankBy(paidBatchRecords, (r) => r.title, (r) => r.title);
  const usdOf = usdPart(paidBatchRecords);
  const orderedIds = new Set(batches.filter((b) => classifyBatch(b) !== "void").map((b) => b.collegeId));
  const paidIds = new Set(paid.map((b) => b.collegeId));
  const ordered = colleges.filter((c) => orderedIds.has(c.id));
  const payingColleges = colleges.filter((c) => paidIds.has(c.id));
  const insights: BillingInsights = {
    usd: usdOf.info,
    promos: [],
    flow: { inLabel: "Batches paid", outLabel: "Paid out to colleges", months: flow.points, approx: false, note: "" },
    funnel: {
      title: "From listed to paying",
      caption: "Each step is a subset of the one before it.",
      steps: [
        { label: "Colleges listed", n: colleges.length, view: "all_colleges" },
        { label: "Ordered a batch", n: ordered.length, view: "ordered_colleges" },
        { label: "Paid a batch", n: payingColleges.length, view: "paying_colleges" },
      ],
    },
    balance: null,
    ranking: { title: "Top paying colleges", caption: "By money received for seat batches", rows: top.rows, groups: top.groups, allView: "revenue", approx: false },
  };

  const views = viewMap([
    ...flow.views,
    ...top.views,
    usdOf.view,
    ["all_colleges", "All colleges", colleges.map(collegeRecord)],
    ["ordered_colleges", "Colleges that ordered a batch", ordered.map(collegeRecord)],
    ["paying_colleges", "Colleges that paid a batch", payingColleges.map(collegeRecord)],
    ["colleges", "Partner colleges", partners.map(collegeRecord)],
    ["seats", "Seat purchases", seatPurchases.filter((b) => b.status === "paid").map(batchRecord)],
    ["revenue", "College payments received", paid.map(batchRecord)],
    ["pending", "Batches awaiting payment", pending.map(batchRecord)],
    ["paid_out", "Paid out to colleges", paidOutRows.map(payoutRecord)],
    ...BATCH_COHORTS.map((c): [string, string, BillingRecord[]] => [`batch:${c}`, BATCH_COHORT_LABEL[c], batches.filter((b) => classifyBatch(b) === c).map(batchRecord)]),
  ]);
  const seatsBought = seatPurchases.filter((b) => b.status === "paid").reduce((n, b) => n + b.seats, 0);

  const summary: BillingSummary = {
    tab: "college",
    insights,
    kpis: [
      { label: "Partner colleges", value: count(partners.length), hint: "Active partners", view: "colleges" },
      { label: "Seats bought", value: count(seatsBought), hint: "Paid seat purchases (drive orders add none)", view: "seats" },
      { label: "Revenue from colleges", value: moneyValue(revenue), hint: `${plural(paid.length, "paid batch", "paid batches")}, INR`, view: "revenue" },
      { label: "Awaiting payment", value: count(pending.length), hint: pending.length ? `${plural(pending.length, "batch", "batches")} worth ${consolidateInr(pendingMoney).minor ? (consolidateInr(pendingMoney).minor / 100).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }) : "₹0"}` : "Nothing outstanding", view: "pending" },
      { label: "Paid out to colleges", value: moneyValue(paidOut), hint: `${plural(paidOutRows.length, "withdrawal")}`, view: "paid_out" },
    ],
    chart: { title: "Seat batches by state", caption: "Every seat batch is in exactly one slice.", total: batches.length, unit: "batches", slices },
    notes: ["Seat purchases raise a college's seat cap. Drive orders are paid batches that back a campus drive and add no seats. Void batches were cancelled."],
  };
  return { summary, views };
}

// ===================================================================== All

export async function buildAll(): Promise<Built> {
  const [i, e, c] = await Promise.all([buildIntern(), buildEmployer(), buildCollege()]);
  const tagged = (src: string, rows: BillingRecord[]) => rows.map((r) => ({ ...r, id: `${src}:${r.id}`, tag: `${src[0].toUpperCase()}${src.slice(1)} · ${r.tag}` }));
  const rec = (b: Built, key: string) => b.views.get(key)?.rows ?? [];
  const receipts = {
    intern: tagged("student", rec(i, "revenue")),
    employer: tagged("employer", rec(e, "revenue")),
    college: tagged("college", rec(c, "revenue")),
  };
  const sumOf = (b: Built, label: string) => (b.summary.kpis.find((k) => k.label === label)?.value as { money: Money }).money;
  const rI = sumOf(i, "Revenue from students");
  const rE = sumOf(e, "Revenue from employers");
  const rC = sumOf(c, "Revenue from colleges");
  const total = sumMoney(sumMoney(rI, rE), rC);
  const bonusMoney = rec(i, "bonuses").reduce((acc, r) => (r.money ? sumMoney(acc, r.money) : acc), NO_MONEY);
  const payrollMoney = rec(i, "payroll").reduce((acc, r) => (r.money ? sumMoney(acc, r.money) : acc), NO_MONEY);
  const out = sumMoney(sumMoney(sumMoney(sumOf(i, "Stipends paid out"), bonusMoney), payrollMoney), sumOf(c, "Paid out to colleges"));
  const refunded = sumOf(e, "Refunded");
  const unpaidStudents = rec(i, "pending_students").length;
  const unpaidOrders = rec(e, "unpaid").length;
  const pendingBatches = rec(c, "pending").length;
  const outRows = [...tagged("stipend", rec(i, "stipends")), ...tagged("completion bonus", rec(i, "bonuses")), ...tagged("payroll salary", rec(i, "payroll")), ...tagged("college payout", rec(c, "paid_out"))];

  const src: [string, string, Money, number][] = [["intern", "Students", rI, receipts.intern.length], ["employer", "Employers", rE, receipts.employer.length], ["college", "Colleges", rC, receipts.college.length]];
  const slices: Slice[] = src.map(([key, label, money, n]) => ({ key, label, count: n, money, weight: consolidateInr(money).minor, view: `src:${key}` }));

  const receivedRows = [...receipts.intern, ...receipts.employer, ...receipts.college];
  const usdOf = usdPart(receivedRows);
  const flow = monthlyFlow(receivedRows, [...outRows, ...tagged("refund", rec(e, "refund_money"))], flowMonths());
  const top = rankBy(receivedRows, (r) => {
    // Colleges by name (a batch's subtitle is its seat count); people and companies by email.
    const src = r.tag.split(" · ")[0];
    return `${src}|${src === "College" ? r.title : r.subtitle || r.title}`;
  }, (r) => r.title);
  const insights: BillingInsights = {
    usd: usdOf.info,
    promos: [...i.summary.insights.promos, ...e.summary.insights.promos],
    flow: { inLabel: "Received", outLabel: "Paid out and refunded", months: flow.points, approx: flow.approx, note: "Employer refunds are shown in the month the order was paid." },
    funnel: null,
    balance: { received: total, paidOut: out, refunded },
    ranking: { title: "Biggest payers", caption: "Students, employers and colleges, by money received", rows: top.rows, groups: top.groups, allView: "received", approx: top.approx },
  };

  const views = viewMap([
    ...flow.views,
    ...top.views,
    usdOf.view,
    // The promo bars open the same lists as on the Intern and Employer tabs.
    ...[...i.views, ...e.views].filter(([k]) => /^[se]:(band|code):/.test(k)).map(([k, v]): [string, string, BillingRecord[]] => [k, v.title, v.rows]),
    ["received", "Everything received", [...receipts.intern, ...receipts.employer, ...receipts.college]],
    ["paid_out", "Everything paid out", outRows],
    ["awaiting", "Waiting on a payment", [...tagged("student", rec(i, "pending_students")), ...tagged("employer", rec(e, "unpaid")), ...tagged("college", rec(c, "pending"))]],
    ["refunded", "Refunded employer orders", tagged("employer", rec(e, "refunded"))],
    ["src:intern", "Received from students", receipts.intern],
    ["src:employer", "Received from employers", receipts.employer],
    ["src:college", "Received from colleges", receipts.college],
  ]);
  const summary: BillingSummary = {
    tab: "all",
    insights,
    kpis: [
      { label: "Total received", value: moneyValue(total), hint: "Students, employers and colleges, gross", view: "received" },
      { label: "Total paid out", value: moneyValue(out), hint: "Stipends and college withdrawals", view: "paid_out" },
      { label: "Waiting on a payment", value: count(unpaidStudents + unpaidOrders + pendingBatches), hint: `${plural(unpaidStudents, "student")}, ${plural(unpaidOrders, "order")}, ${plural(pendingBatches, "batch", "batches")}`, view: "awaiting" },
      { label: "Refunded", value: moneyValue(refunded), hint: "Employer orders", view: "refunded" },
    ],
    chart: { title: "Where the money came from", caption: "Bar length is each source's share of everything received (USD at ₹100 for the length only).", total: slices.reduce((n, s) => n + s.count, 0), unit: "receipts", slices },
    notes: ["One view of the three tabs. Click a source for its payments; each line opens the same invoice that person or company sees."],
  };
  return { summary, views };
}

export const buildTab = (tab: BillingTab): Promise<Built> => (tab === "employer" ? buildEmployer() : tab === "college" ? buildCollege() : tab === "all" ? buildAll() : buildIntern());

/** One drill-down list, searched and paged. Unknown view → null (the route answers 400). */
export function pageOf(built: Built, view: string, q: string, page: number, per: number) {
  const v = built.views.get(view);
  if (!v) return null;
  const needle = q.trim().toLowerCase();
  const rows = needle ? v.rows.filter((r) => [r.title, r.subtitle, r.tag, r.status, r.note, r.id].join(" ").toLowerCase().includes(needle)) : v.rows;
  const pages = Math.max(1, Math.ceil(rows.length / per));
  const current = Math.min(Math.max(1, page), pages);
  return { rows: rows.slice((current - 1) * per, current * per), total: rows.length, page: current, pages, title: v.title };
}
