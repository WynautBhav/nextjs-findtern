import assert from "node:assert/strict";
import { test } from "node:test";

import { filterBonuses, bonusTotals, type BonusRow } from "../completion-bonus-rows.ts";
import { rowsInView, guaranteeTotals, type GuaranteeRefundRow } from "../guarantee-refunds.ts";
import { istMonthKeys } from "../revenue.ts";
import { renewalRows } from "../../subscription/renewal.ts";
import type { SubscriptionRow } from "../../subscription/admin-list.ts";
import { FILTERS, VIEWS, financeHref, type FinanceSection, INTERN_EXTRA_PAGES, INTERN_TABS, internTabPath, PAYMENT_TYPES } from "./contract.ts";
import { assembleOverview, type OverviewInputs } from "./overview.ts";

const now = new Date("2026-12-01T06:00:00Z");

const guarantee = (status: string, amountMinor: number, currency = "INR", eligibleOn: string | null = null): GuaranteeRefundRow =>
  ({ internId: status + amountMinor, name: "", email: "", paid: { amountMinor, currency }, target: null, result: { status, reason: null, amountMinor, currency, windowStart: null, windowEnd: null, eligibleOn, text: "", canRefund: false } }) as unknown as GuaranteeRefundRow;
const bonus = (payoutStatus: string | null, amountMinor: number | null): BonusRow =>
  ({ proposalId: String(Math.random()), internId: "i", internName: "n", internEmail: null, employerId: null, companyName: null, projectName: null, completedAt: null, bandId: null, amountMinor, payoutId: null, payoutStatus, referenceId: null, paidAt: null }) as BonusRow;
const sub = (id: string, status: string, endsAt: string): SubscriptionRow => ({ employerId: id, company: id, email: "", status, endsAt }) as unknown as SubscriptionRow;

const base = (): OverviewInputs => ({
  now,
  received: { employer: { inr: 1_000_000, usd: 5_000 }, intern: { inr: 200_000, usd: 100 }, college: { inr: 300_000, usd: 0 } },
  refunded: { inr: 50_000, usd: 1_000 },
  paidOut: { intern: { inr: 120_000, usd: 200 }, college: { inr: 30_000, usd: 0 } },
  employerDue: { inr: 400_000, usd: 2_000 },
  employerPayers: { inr: 7, usd: 2 },
  gst: { cgstMinor: 10, sgstMinor: 10, igstMinor: 30, totalMinor: 50 },
  proRevenue: { INR: { exGstMinor: 84_746 }, USD: { exGstMinor: 1_000 } },
  counts: { payoutsDue: 4, collegeRequests: 2, surplus: 3, offersAwaitingPayment: 5 },
  guaranteeRows: [guarantee("due", 9_900), guarantee("overdue", 4_900, "USD"), guarantee("not_eligible", 1), guarantee("running", 9_900, "INR", "2026-12-20"), guarantee("running", 9_900, "INR", "2027-06-01")],
  bonusRows: [bonus(null, 100_000), bonus("pending", 150_000), bonus("failed", 50_000), bonus("paid", 250_000)],
  subscriptionRows: [sub("a", "expiring", "2026-12-10T00:00:00Z"), sub("b", "expired", "2026-11-20T00:00:00Z"), sub("c", "active", "2027-05-01T00:00:00Z")],
  collegeOrderRows: [{ status: "created", amountMinor: 80_000 }, { status: "paid", amountMinor: 500_000 }, { status: "created", amountMinor: 20_000 }],
  receiptsInr: new Map([["2026-12", { totalMinor: 1_000, count: 1 }], ["2026-11", { totalMinor: 500, count: 1 }]]),
  receiptsUsd: new Map([["2026-12", { totalMinor: 10, count: 1 }]]),
  outRows: [{ date: "2026-12-01", inrMinor: 300 }, { date: "2026-11-15", inrMinor: 200 }, { date: "2020-01-01", inrMinor: 9_999 }],
});

test("revenue is received less refunds at the fixed rate, and the sources sum to what came in", () => {
  const o = assembleOverview(base());
  // employer ₹10,000 + $50, candidates ₹2,000 + $1, college ₹3,000; refunds ₹500 + $10.
  const gross = 1_000_000 + 5_000 * 100 + 200_000 + 100 * 100 + 300_000;
  assert.equal(o.revenue.kind, "money");
  assert.equal(o.revenue.value, gross - (50_000 + 1_000 * 100));
  assert.equal(o.bySource.reduce((n, s) => n + s.value, 0), gross);
  assert.deepEqual(o.revenue.split, { inr: 1_000_000 + 210_000 + 300_000 - 50_000, usd: 4_000 });
});

test("candidate money is rupees only: a dollar fee is converted, never shown as dollars", () => {
  const o = assembleOverview(base());
  assert.equal(o.bySource.find((s) => s.key === "candidates")?.value, 200_000 + 100 * 100);
  const paidOut = o.cards.find((c) => c.key === "paidOutInterns")!;
  assert.equal(paidOut.value, 120_000 + 200 * 100);
  assert.equal(paidOut.split, undefined);
});

test("employer rupees and dollars stay apart, with the companies paying in each", () => {
  const { inr, usd } = assembleOverview(base()).employerCurrency;
  assert.deepEqual([inr.split, inr.count, inr.noun], [{ inr: 950_000, usd: 0 }, 7, "companies"]);
  assert.deepEqual([usd.split, usd.count, usd.value], [{ inr: 0, usd: 4_000 }, 2, 400_000]);
});

test("each alert count is what its own list function returns", () => {
  const i = base();
  const o = assembleOverview(i);
  const alert = (k: string) => o.alerts.find((a) => a.key === k)!;
  const due = guaranteeTotals(i.guaranteeRows, now).due;
  assert.equal(alert("guaranteeDue").count, rowsInView(i.guaranteeRows, "due", now).length);
  assert.equal(alert("guaranteeDue").count, 2);
  assert.equal(alert("guaranteeDue").amountMinorInr, due.inrMinor);
  assert.equal(alert("bonusesOwed").count, filterBonuses(i.bonusRows, "owed", "").length);
  assert.equal(alert("bonusesOwed").count, 3);
  assert.equal(alert("bonusesOwed").amountMinorInr, bonusTotals(i.bonusRows).owedMinor);
  assert.equal(alert("proRenewals").count, renewalRows(i.subscriptionRows, now).length);
  assert.equal(alert("proRenewals").count, 2);
  assert.equal(alert("collegeOrders").count, 2);
  assert.equal(alert("collegeOrders").amountMinorInr, 100_000);
  assert.equal(alert("payoutsDue").count, 4);
  assert.equal(alert("surplus").count, 3);
  assert.equal(alert("collegeRequests").count, 2);
  assert.equal(alert("employerOffers").count, 5);
});

test("a count that failed to load is left out, never shown as 0", () => {
  const o = assembleOverview({ ...base(), counts: { payoutsDue: null, collegeRequests: 0, surplus: null, offersAwaitingPayment: 1 } });
  const keys = o.alerts.map((a) => a.key);
  assert.ok(!keys.includes("payoutsDue") && !keys.includes("surplus"));
  assert.equal(o.alerts.find((a) => a.key === "collegeRequests")?.tone, "neutral");
  assert.equal(o.alerts.find((a) => a.key === "employerOffers")?.tone, "warning");
});

test("every link is a financeHref into a real view with real filter values, and no candidate link has a currency", () => {
  const o = assembleOverview(base());
  const hrefs = [o.revenue.href, o.gst.href, ...o.bySource.map((s) => s.href), o.employerCurrency.inr.href, o.employerCurrency.usd.href, ...o.cards.map((c) => c.href), ...o.alerts.map((a) => a.href)];
  const sections = ["candidates", "employers", "colleges", "invoices"] as const;
  for (const h of hrefs) {
    const u = new URL(h, "http://x");
    // Billing & payments › Intern: a tab of its own, with the contract's filter values (and `type` on Payments).
    const tab = [...INTERN_TABS, ...(Object.keys(INTERN_EXTRA_PAGES) as (keyof typeof INTERN_EXTRA_PAGES)[])].find((t) => internTabPath(t) === u.pathname);
    if (tab) {
      for (const [k, v] of u.searchParams) assert.ok(k === "type" ? v in PAYMENT_TYPES : k === "q" || Object.keys((FILTERS as Record<string, Record<string, string>>)[k] ?? {}).includes(v), h);
      assert.ok(!h.includes("currency="), h);
      continue;
    }
    const section = sections.find((s) => financeHref(s) === u.pathname) ?? ("overview" as FinanceSection);
    const view = u.searchParams.get("view");
    if (view) assert.ok((VIEWS[section as (typeof sections)[number]] as readonly string[]).includes(view), h);
    // Findtern Pro has its own status set (employers.ts PRO_STATUS: the Subscriptions tabs), every other view the contract's.
    const allowed = (k: string) => (k === "status" && view === "pro" ? ["active", "expiring", "renewals", "expired"] : Object.keys((FILTERS as Record<string, Record<string, string>>)[k] ?? {}));
    for (const [k, v] of u.searchParams) if (k !== "view") assert.ok(allowed(k).includes(v), h);
    assert.equal(h, financeHref(section, Object.fromEntries(u.searchParams)), h);
  }
  for (const h of hrefs.filter((x) => x.includes("/candidates"))) assert.ok(!h.includes("currency="), h);
});

test("twelve months, oldest first: rupee and dollar receipts combined; payouts and refunds out; old rows ignored", () => {
  const o = assembleOverview(base());
  assert.deepEqual(o.monthly.map((m) => m.month), istMonthKeys(now, 12));
  const dec = o.monthly[11];
  assert.deepEqual([dec.month, dec.inMinor, dec.outMinor], ["2026-12", 1_000 + 10 * 100, 300]);
  assert.deepEqual([o.monthly[10].inMinor, o.monthly[10].outMinor], [500, 200]);
  assert.equal(o.monthly.reduce((n, m) => n + m.outMinor, 0), 500);
});

test("GST passes through and the cards carry employer dues, Pro ex-GST, colleges and refunds", () => {
  const o = assembleOverview(base());
  assert.deepEqual([o.gst.cgstMinor, o.gst.sgstMinor, o.gst.igstMinor], [10, 10, 30]);
  const card = (k: string) => o.cards.find((c) => c.key === k)!;
  assert.deepEqual([card("employerDues").value, card("employerDues").split], [400_000 + 200_000, { inr: 400_000, usd: 2_000 }]);
  assert.deepEqual([card("proRevenue").value, card("proRevenue").split], [84_746 + 100_000, { inr: 84_746, usd: 1_000 }]);
  assert.equal(card("paidOutColleges").value, 30_000);
  assert.deepEqual([card("refunds").value, card("refunds").split], [50_000 + 100_000, { inr: 50_000, usd: 1_000 }]);
  assert.equal(o.asOf, now.toISOString());
});
