import assert from "node:assert/strict";
import test from "node:test";

import {
  creditLabel,
  orderCredits,
  MIN_GATEWAY_MINOR,
  monthChargeMinor,
  monthIsPaid,
  monthsCompletedBy,
  orderForMonth,
  planConsume,
  planCreditUse,
  surplusFor,
} from "./employer-credit.ts";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
/** Every day of [from, to] as a Present day of `hours` (or the 8-hour default). */
function days(from: string, to: string, hours?: number, status = "Present") {
  const out: { date: string; status: string; hours?: number }[] = [];
  for (let t = d(from).getTime(); t <= d(to).getTime(); t += 86_400_000) out.push({ date: new Date(t).toISOString().slice(0, 10), status, ...(hours != null ? { hours } : {}) });
  return out;
}
const sheet = (id: string, from: string, to: string, entries: unknown) => ({ id, periodStart: d(from), periodEnd: d(to), entries });

/* ── Which month an approval completes, and its hours ─────────────────── */

test("an approved sheet covering a whole engagement month completes that month, with its approved hours", () => {
  // 6 Oct start: month 1 is 6 Oct to 5 Nov. 10 Present days of 8 h, the rest Absent.
  const entries = [...days("2026-10-06", "2026-10-15"), ...days("2026-10-16", "2026-11-05", undefined, "Absent")];
  const s = sheet("t1", "2026-10-06", "2026-11-05", entries);
  assert.deepEqual(monthsCompletedBy("2026-10-06", 2, [s], s), [{ k: 1, start: "2026-10-06", end: "2026-11-05", hours: 80 }]);
});

test("a month split over two sheets completes only when both are approved, and sums both", () => {
  const a = sheet("a", "2026-10-06", "2026-10-31", days("2026-10-06", "2026-10-31", 4));
  const b = sheet("b", "2026-11-01", "2026-11-05", days("2026-11-01", "2026-11-05", 4));
  assert.deepEqual(monthsCompletedBy("2026-10-06", 2, [a], a), [], "half the month is still open");
  const done = monthsCompletedBy("2026-10-06", 2, [a, b], b);
  assert.equal(done.length, 1);
  assert.equal(done[0].k, 1);
  assert.equal(done[0].hours, 31 * 4);
});

test("a day two sheets both list counts once", () => {
  const a = sheet("a", "2026-10-06", "2026-11-05", days("2026-10-06", "2026-11-05", 1));
  const b = sheet("b", "2026-11-05", "2026-11-05", days("2026-11-05", "2026-11-05", 1));
  assert.equal(monthsCompletedBy("2026-10-06", 2, [a, b], b)[0].hours, 31);
});

test("no anchor, or a sheet outside the engagement, completes nothing", () => {
  const s = sheet("t1", "2026-10-06", "2026-11-05", []);
  assert.deepEqual(monthsCompletedBy(null, 2, [s], s), []);
  const late = sheet("x", "2027-03-01", "2027-03-31", []);
  assert.deepEqual(monthsCompletedBy("2026-10-06", 2, [late], late), []);
});

/* ── The surplus rule: (hours paid - approved hours) x rate, GST inside ── */

test("surplus = (hours paid - approved) x the offer's hourly rate, with the GST inside it split out (INR)", () => {
  // 176 h at ₹250/h = ₹44,000 charged for the month; 160 h approved -> 16 h x ₹250 = ₹4,000.
  const s = surplusFor({ hoursPaid: 176, hoursWorked: 160, monthChargeMinor: 4_400_000, currency: "INR" });
  assert.ok(s);
  assert.equal(s.amountMinor, 400_000);
  assert.equal(s.rateMinor, 25_000);
  // Rates are GST-inclusive: 4000 = 3389.83 + 610.17.
  assert.equal(s.gstMinor, 61_017);
});

test("a USD month carries no GST", () => {
  const s = surplusFor({ hoursPaid: 160, hoursWorked: 120, monthChargeMinor: 160_000, currency: "USD" });
  assert.equal(s?.amountMinor, 40_000);
  assert.equal(s?.gstMinor, 0);
});

test("a discounted month (campus drive) refunds at the rate actually charged, never more than was charged", () => {
  // List 176 h x ₹250 = ₹44,000, 15% off -> ₹37,400 charged. Half the hours worked -> half the charge back.
  const s = surplusFor({ hoursPaid: 176, hoursWorked: 88, monthChargeMinor: 3_740_000, currency: "INR" });
  assert.equal(s?.amountMinor, 1_870_000);
  const none = surplusFor({ hoursPaid: 176, hoursWorked: 0, monthChargeMinor: 3_740_000, currency: "INR" });
  assert.equal(none?.amountMinor, 3_740_000, "a month with no hours gives back the month, not more");
});

test("no surplus when every paid hour was worked, or more; or nothing is known about the month", () => {
  assert.equal(surplusFor({ hoursPaid: 176, hoursWorked: 176, monthChargeMinor: 4_400_000, currency: "INR" }), null);
  assert.equal(surplusFor({ hoursPaid: 176, hoursWorked: 200, monthChargeMinor: 4_400_000, currency: "INR" }), null);
  assert.equal(surplusFor({ hoursPaid: 0, hoursWorked: 0, monthChargeMinor: 4_400_000, currency: "INR" }), null);
  assert.equal(surplusFor({ hoursPaid: 176, hoursWorked: 100, monthChargeMinor: 0, currency: "INR" }), null);
});

test("fractional hours round once, to the nearest paisa", () => {
  const s = surplusFor({ hoursPaid: 176, hoursWorked: 175.5, monthChargeMinor: 4_400_000, currency: "INR" });
  assert.equal(s?.amountMinor, 12_500);
});

/* ── Was the month paid, and what did it cost ─────────────────────────── */

const ledger = (over: Record<string, unknown>) => ({ plan: "postpaid", months: 3, monthsPaid: 1, monthlyMinor: 4_400_000, totalMinor: 13_700_000, feeMinor: 500_000, ...over }) as never;

test("a month counts as paid only when the employer's paid months reach it", () => {
  assert.equal(monthIsPaid(ledger({ monthsPaid: 1 }), 1), true);
  assert.equal(monthIsPaid(ledger({ monthsPaid: 1 }), 2), false);
  assert.equal(monthIsPaid(ledger({ plan: "upfront", monthsPaid: 3 }), 3), true);
  assert.equal(monthIsPaid(ledger({ plan: "unpaid", monthsPaid: 0 }), 1), false);
  assert.equal(monthIsPaid(ledger({ plan: "full_time", monthsPaid: 1 }), 1), false);
});

test("the month's charge: the monthly charge on a month-by-month plan, an equal share of the engagement (fee out) when paid upfront", () => {
  assert.equal(monthChargeMinor(ledger({ plan: "postpaid" })), 4_400_000);
  assert.equal(monthChargeMinor(ledger({ plan: "monthly" })), 4_400_000);
  // Upfront 3 months, 10% off: 13,200,000 x 0.9 = 11,880,000 + fee 500,000 = 12,380,000 total.
  assert.equal(monthChargeMinor(ledger({ plan: "upfront", totalMinor: 12_380_000 })), 3_960_000);
  assert.equal(monthChargeMinor(ledger({ plan: "unpaid" })), null);
});

/* ── Which order paid a month (for a refund against it) ───────────────── */

const ord = (id: string, paidAt: string, notes: Record<string, unknown>, status = "paid") => ({ id, status, paidAt: new Date(paidAt), raw: { notes } });

test("the order that paid month k: the post-paid fee order for month 1, then each due-month order in turn", () => {
  const orders = [
    ord("o3", "2026-12-04", { proposalIds: ["h1"], paymentMode: "monthly", dueProposalIds: ["h1"] }),
    ord("o1", "2026-10-01", { proposalIds: ["h1"], paymentMode: "hiring_fee", firstMonthProposalIds: ["h1"] }),
    ord("o2", "2026-11-04", { proposalIds: ["h1"], paymentMode: "monthly", dueProposalIds: ["h1"] }),
    ord("ox", "2026-11-05", { proposalIds: ["h2"], paymentMode: "monthly", dueProposalIds: ["h2"] }),
  ];
  assert.equal(orderForMonth("h1", 1, orders)?.id, "o1");
  assert.equal(orderForMonth("h1", 2, orders)?.id, "o2");
  assert.equal(orderForMonth("h1", 3, orders)?.id, "o3");
  assert.equal(orderForMonth("h1", 4, orders), null);
});

test("an upfront hire's months were all paid by its one order", () => {
  const orders = [ord("u1", "2026-10-01", { proposalIds: ["h1"], paymentMode: "total" })];
  assert.equal(orderForMonth("h1", 1, orders)?.id, "u1");
  assert.equal(orderForMonth("h1", 3, orders)?.id, "u1");
});

/* ── Using rolled-over credit on the next payment ─────────────────────── */

test("credit comes off the next payment, oldest first, never more than the payment", () => {
  const plan = planCreditUse([{ id: "c1", amountMinor: 300_000 }, { id: "c2", amountMinor: 500_000 }], 600_000);
  assert.equal(plan.appliedMinor, 600_000);
  assert.deepEqual(plan.uses, [{ id: "c1", minor: 300_000 }, { id: "c2", minor: 300_000 }]);
});

test("credit larger than the payment covers it all; the rest waits for the payment after", () => {
  const plan = planCreditUse([{ id: "c1", amountMinor: 900_000 }], 600_000);
  assert.equal(plan.appliedMinor, 600_000);
  assert.deepEqual(plan.uses, [{ id: "c1", minor: 600_000 }]);
});

test("a remainder below the gateway's minimum charge is not left: the credit stops short so at least the minimum is paid", () => {
  const plan = planCreditUse([{ id: "c1", amountMinor: 599_950 }], 600_000);
  assert.equal(plan.appliedMinor, 600_000 - MIN_GATEWAY_MINOR);
  assert.deepEqual(plan.uses, [{ id: "c1", minor: 600_000 - MIN_GATEWAY_MINOR }]);
});

test("no credit, or nothing payable, applies nothing", () => {
  assert.deepEqual(planCreditUse([], 600_000), { appliedMinor: 0, uses: [] });
  assert.deepEqual(planCreditUse([{ id: "c1", amountMinor: 100 }], 0), { appliedMinor: 0, uses: [] });
});

/* ── Consuming it once when the order is paid ─────────────────────────── */

const row = (id: string, amountMinor: number, over: Record<string, unknown> = {}) => ({ id, amountMinor, status: "rolled_over", appliedPaymentId: null as string | null, ...over });

test("paying the order marks each credit it used; a part used splits off the rest as new credit", () => {
  const ops = planConsume([row("c1", 300_000), row("c2", 500_000)], [{ id: "c1", minor: 300_000 }, { id: "c2", minor: 300_000 }]);
  assert.ok(ops.ok);
  assert.deepEqual(ops.apply, [{ id: "c1", minor: 300_000 }, { id: "c2", minor: 300_000 }]);
  assert.deepEqual(ops.leftover, [{ fromId: "c2", minor: 200_000 }]);
});

test("a credit already used by another order is never used twice: the second order is refused for review", () => {
  const used = planConsume([row("c1", 300_000, { appliedPaymentId: "p-other" })], [{ id: "c1", minor: 300_000 }]);
  assert.equal(used.ok, false);
  const gone = planConsume([row("c1", 300_000, { status: "refunded" })], [{ id: "c1", minor: 300_000 }]);
  assert.equal(gone.ok, false);
  const missing = planConsume([], [{ id: "c1", minor: 300_000 }]);
  assert.equal(missing.ok, false);
  const short = planConsume([row("c1", 100_000)], [{ id: "c1", minor: 300_000 }]);
  assert.equal(short.ok, false, "more than the credit holds");
});

test("the employer's line names the month the credit comes from", () => {
  assert.equal(creditLabel("2026-10-06"), "Credit from Oct 2026");
  assert.equal(creditLabel(null), "Credit");
});

test("an order's credit lines are read back from what checkout stored, junk ignored", () => {
  const raw = { credit: { appliedMinor: 500, uses: [{ id: "c1", minor: 300, label: "Credit from Oct 2026" }, { id: "c2", minor: 200 }, { id: "", minor: 9 }, { id: "c3", minor: -1 }] } };
  assert.deepEqual(orderCredits(raw), [
    { id: "c1", minor: 300, label: "Credit from Oct 2026" },
    { id: "c2", minor: 200, label: "Credit" },
  ]);
  assert.deepEqual(orderCredits(null), []);
  assert.deepEqual(orderCredits({ credit: { uses: "x" } }), []);
});

test("privacy: what the employer is shown of a credit is the amount and the month only, never the intern or their pay", () => {
  const raw = { credit: { uses: [{ id: "c1", minor: 300, label: "Credit from Oct 2026", internName: "Asha Rao", stipendMinor: 2_000_000, payoutMinor: 1, hoursWorked: 160 }] } };
  const shown = orderCredits(raw);
  assert.deepEqual(Object.keys(shown[0]).sort(), ["id", "label", "minor"]);
  assert.doesNotMatch(JSON.stringify(shown), /Asha|stipend|payout|hours/i);
});
