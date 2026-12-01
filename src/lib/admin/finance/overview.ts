import { bonusTotals, filterBonuses, type BonusRow } from "../completion-bonus-rows.ts";
import { consolidateInr, type Money } from "../billing/currency.ts";
import { guaranteeTotals, rowsInView, type GuaranteeRefundRow } from "../guarantee-refunds.ts";
import type { GstTotals } from "../gst-split.ts";
import { fillBuckets, istMonthKeys, type Bucket } from "../revenue.ts";
import { renewalRows } from "../../subscription/renewal.ts";
import type { SubscriptionRow } from "../../subscription/admin-list.ts";
import { financeHref, type Alert, type FinanceOverview, type Metric } from "./contract.ts";

/**
 * The Finance overview, assembled from the figures the existing loaders already return (overview-load.ts reads them).
 * No money is defined here: a total is `consolidateInr` (₹100 = $1) over the loaders' own `Money`, an alert count is the
 * same list function the section's page calls (rowsInView, filterBonuses, renewalRows), and a link is `financeHref`.
 * Candidate money is rupees only: a dollar-sourced candidate amount is converted at the same rate, never shown as $.
 * Pure: no DB, no React.
 */

export type OverviewInputs = {
  now: Date;
  /** loadCollected: money received, gross, each currency apart. */
  received: { employer: Money; intern: Money; college: Money };
  /** loadRefundedWithin: employer money refunded. */
  refunded: Money;
  /** loadPayoutTotals: internPaidOut and collegePaidOut. */
  paidOut: { intern: Money; college: Money };
  /** moneyTotalsSplit(...).due over the receivables rows: what employers still owe. */
  employerDue: Money;
  /** Companies with a settled payment, per currency. */
  employerPayers: { inr: number; usd: number };
  /** shapeGst over loadGstRows, as Transactions shows it. */
  gst: GstTotals;
  /** subscriptionSummary(...).revenue: Findtern Pro money without GST, per currency. */
  proRevenue: Record<string, { exGstMinor: number }>;
  /** Queue counts (loadQueueCounts) and the surplus count; null = failed to load. */
  counts: { payoutsDue: number | null; collegeRequests: number | null; surplus: number | null; offersAwaitingPayment: number | null };
  guaranteeRows: readonly GuaranteeRefundRow[];
  bonusRows: BonusRow[];
  subscriptionRows: readonly SubscriptionRow[];
  /** loadCollegeOrders rows; "created" is awaiting payment, as collegeMoneySummary counts it. */
  collegeOrderRows: readonly { status: string; amountMinor: number }[];
  /** loadReceiptBuckets("month", 12, now) in ₹ and in $. */
  receiptsInr: ReadonlyMap<string, Bucket>;
  receiptsUsd: ReadonlyMap<string, Bucket>;
  /** Money out with its India day (`YYYY-MM-DD`): paid payables and refunds from the receivables ledger, ₹-equivalent. */
  outRows: readonly { date: string; inrMinor: number }[];
};

const inr = (m: Money) => consolidateInr(m).minor;
const money = (key: string, label: string, m: Money, href: string, extra: Partial<Metric> = {}): Metric => ({ key, label, value: inr(m), kind: "money", href, ...extra });
const split = (m: Money): Pick<Metric, "split"> => ({ split: m });

export function assembleOverview(i: OverviewInputs): FinanceOverview {
  const { employer, intern, college } = i.received;
  const candidatesInr = inr(intern); // candidates are 100% ₹
  const net: Money = { inr: employer.inr + candidatesInr + college.inr - i.refunded.inr, usd: employer.usd - i.refunded.usd };

  const owed = bonusTotals(i.bonusRows);
  const due = guaranteeTotals(i.guaranteeRows, i.now);
  const dueRows = rowsInView(i.guaranteeRows, "due", i.now);
  const awaiting = i.collegeOrderRows.filter((r) => r.status === "created");
  const renewals = renewalRows(i.subscriptionRows, i.now);

  const alert = (key: string, label: string, count: number | null, href: string, amountMinorInr?: number): Alert[] =>
    count === null ? [] : [{ key, label, count, href, tone: count > 0 ? "warning" : "neutral", ...(amountMinorInr === undefined ? {} : { amountMinorInr }) }];

  const keys = istMonthKeys(i.now, 12);
  const inInr = fillBuckets(keys, i.receiptsInr);
  const inUsd = fillBuckets(keys, i.receiptsUsd);

  return {
    revenue: { ...money("revenue", "Revenue", net, financeHref("invoices"), split(net)), hint: "Received less refunds" },
    bySource: [
      { key: "candidates", label: "Candidates", value: candidatesInr, href: financeHref("candidates", { view: "fees" }) },
      { key: "employers", label: "Employers", value: inr(employer), href: financeHref("employers", { view: "payments" }) },
      { key: "colleges", label: "Colleges", value: college.inr, href: financeHref("colleges", { view: "orders" }) },
    ],
    employerCurrency: {
      inr: money("employersInr", "Employers in ₹", { inr: employer.inr - i.refunded.inr, usd: 0 }, financeHref("employers", { view: "payments", currency: "INR" }), { ...split({ inr: employer.inr - i.refunded.inr, usd: 0 }), count: i.employerPayers.inr, noun: "companies" }),
      usd: money("employersUsd", "Employers in $", { inr: 0, usd: employer.usd - i.refunded.usd }, financeHref("employers", { view: "payments", currency: "USD" }), { ...split({ inr: 0, usd: employer.usd - i.refunded.usd }), count: i.employerPayers.usd, noun: "companies" }),
    },
    gst: { cgstMinor: i.gst.cgstMinor, sgstMinor: i.gst.sgstMinor, igstMinor: i.gst.igstMinor, href: financeHref("invoices") },
    cards: [
      money("employerDues", "Employer dues outstanding", i.employerDue, financeHref("employers", { view: "payments", status: "pending" }), split(i.employerDue)),
      money("paidOutInterns", "Paid out to interns", i.paidOut.intern, financeHref("candidates", { view: "payouts", status: "completed" })),
      money("paidOutColleges", "Paid out to colleges", i.paidOut.college, financeHref("colleges", { view: "requests", status: "completed" })),
      money("proRevenue", "Findtern Pro, ex-GST", { inr: i.proRevenue.INR?.exGstMinor ?? 0, usd: i.proRevenue.USD?.exGstMinor ?? 0 }, financeHref("employers", { view: "pro" }), split({ inr: i.proRevenue.INR?.exGstMinor ?? 0, usd: i.proRevenue.USD?.exGstMinor ?? 0 })),
      money("refunds", "Refunds to employers", i.refunded, financeHref("employers", { view: "refunds" }), split(i.refunded)),
      money("guaranteeUpcoming", "Guarantee refunds coming up", { inr: inr({ inr: due.upcoming.inrMinor, usd: due.upcoming.usdMinor }), usd: 0 }, financeHref("candidates", { view: "guarantee" }), { count: due.upcoming.count, noun: "students", hint: "Within 30 days" }),
    ],
    alerts: [
      ...alert("payoutsDue", "Stipend payouts due", i.counts.payoutsDue, financeHref("candidates", { view: "payouts", status: "pending" })),
      ...alert("bonusesOwed", "Completion bonuses to pay", filterBonuses(i.bonusRows, "owed", "").length, financeHref("candidates", { view: "bonuses", status: "pending" }), owed.owedMinor),
      ...alert("guaranteeDue", "Guarantee refunds due now", dueRows.length, financeHref("candidates", { view: "guarantee", status: "pending" }), inr({ inr: due.due.inrMinor, usd: due.due.usdMinor })),
      ...alert("surplus", "Timesheet surplus to decide", i.counts.surplus, financeHref("employers", { view: "surplus", status: "pending" })),
      ...alert("proRenewals", "Pro renewals due", renewals.length, financeHref("employers", { view: "pro", status: "pending" })),
      ...alert("collegeRequests", "College withdrawal requests", i.counts.collegeRequests, financeHref("colleges", { view: "requests", status: "pending" })),
      ...alert("employerOffers", "Accepted offers awaiting payment", i.counts.offersAwaitingPayment, financeHref("employers", { view: "payments", status: "pending" })),
      ...alert("collegeOrders", "College orders awaiting payment", awaiting.length, financeHref("colleges", { view: "orders", status: "pending" }), awaiting.reduce((s, r) => s + r.amountMinor, 0)),
    ],
    monthly: keys.map((month, n) => ({
      month,
      inMinor: inr({ inr: inInr[n].totalMinor, usd: inUsd[n].totalMinor }),
      outMinor: i.outRows.filter((r) => r.date.slice(0, 7) === month).reduce((s, r) => s + r.inrMinor, 0),
    })),
    asOf: i.now.toISOString(),
  };
}
