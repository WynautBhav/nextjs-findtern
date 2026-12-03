import test from "node:test";
import assert from "node:assert/strict";

import { GUARANTEE_MONTHS } from "./guarantee.ts";
import { guaranteeRefund, guaranteeRefundDecision, inGuaranteeView, REFUND_WORKING_DAYS, UPCOMING_DAYS, type GuaranteeRefundStudent } from "./guarantee-refund.ts";
import { requiredPermissions, allows } from "./admin/permissions.ts";

const base: GuaranteeRefundStudent = {
  scoreLiveAt: "2026-06-01T05:00:00Z",
  paid: { amountMinor: 1_249_900 },
  refundedMinor: 0,
  refundStarted: false,
  guarantee: "active",
  guaranteeWhy: null,
  hired: false,
};
const at = (day: string) => new Date(`${day}T06:00:00Z`);

test("the window is GUARANTEE_MONTHS from the score going live, and the refund is 7 working days after it", () => {
  assert.equal(GUARANTEE_MONTHS, 6);
  assert.equal(REFUND_WORKING_DAYS, 7);
  const r = guaranteeRefund(base, at("2026-07-01"));
  assert.equal(r.windowStart, "2026-06-01");
  assert.equal(r.windowEnd, "2026-12-01"); // Tuesday
  assert.equal(r.eligibleOn, "2026-12-10"); // 7 working days: Wed 2 .. Thu 10 (Sat 5 and Sun 6 skipped)
  assert.equal(r.status, "running");
  assert.equal(r.amountMinor, 1_249_900); // exactly what was paid, GST included
  assert.equal(r.text, "May expect ₹12,499 refund after 10 Dec 2026");
});

test("a window that ends on a weekend counts working days from the next Monday", () => {
  const r = guaranteeRefund({ ...base, scoreLiveAt: "2026-05-30T05:00:00Z" }, at("2026-06-02"));
  assert.equal(r.windowEnd, "2026-11-30"); // Monday
  assert.equal(r.eligibleOn, "2026-12-09");
  const sat = guaranteeRefund({ ...base, scoreLiveAt: "2026-06-06T05:00:00Z" }, at("2026-06-07"));
  assert.equal(sat.windowEnd, "2026-12-06"); // Sunday
  assert.equal(sat.eligibleOn, "2026-12-15"); // Mon 7 is day 1
});

test("month ends clamp: 31 Aug plus six months is the last day of February", () => {
  assert.equal(guaranteeRefund({ ...base, scoreLiveAt: "2026-08-31T05:00:00Z" }, at("2026-09-01")).windowEnd, "2027-02-28");
});

test("status moves from running to due (window closed) to overdue (past the working days)", () => {
  assert.equal(guaranteeRefund(base, at("2026-12-01")).status, "running"); // still the last day of the window
  assert.equal(guaranteeRefund(base, at("2026-12-02")).status, "due");
  assert.equal(guaranteeRefund(base, at("2026-12-10")).status, "due");
  assert.equal(guaranteeRefund(base, at("2026-12-11")).status, "overdue");
});

test("India day: a score that went live at 20:00 UTC counts as the next India day", () => {
  assert.equal(guaranteeRefund({ ...base, scoreLiveAt: "2026-06-01T20:00:00Z" }, at("2026-06-02")).windowStart, "2026-06-02");
});

test("not eligible: guarantee ended (with the reason), no guarantee (college code), placed", () => {
  const ended = guaranteeRefund({ ...base, guarantee: "ended", guaranteeWhy: "4 offers missed (4 turned down)" }, at("2026-12-20"));
  assert.equal(ended.status, "not_eligible");
  assert.equal(ended.reason, "4 offers missed (4 turned down)");
  assert.equal(ended.text, "Not eligible: 4 offers missed (4 turned down)");
  assert.equal(ended.amountMinor, 0);
  const none = guaranteeRefund({ ...base, guarantee: "none", guaranteeWhy: "Joined with a college code" }, at("2026-12-20"));
  assert.equal(none.status, "not_eligible");
  assert.equal(none.reason, "Joined with a college code");
  const placed = guaranteeRefund({ ...base, hired: true }, at("2026-12-20"));
  assert.equal(placed.status, "not_eligible");
  assert.equal(placed.reason, "Placed with an employer");
});

test("an ended guarantee with no stored reason still says why in a fixed phrase", () => {
  assert.equal(guaranteeRefund({ ...base, guarantee: "ended" }, at("2026-12-20")).reason, "Guarantee ended");
});

test("nothing paid, nothing to refund: not eligible, whatever the dates say", () => {
  const r = guaranteeRefund({ ...base, paid: { amountMinor: 0 } }, at("2026-12-20"));
  assert.equal(r.status, "not_eligible");
  assert.equal(r.reason, "No fee paid");
});

test("refunded: any settled refund wins, a partial one too (owner, 3 Dec 2026); a started one blocks a second", () => {
  const done = guaranteeRefund({ ...base, refundedMinor: 1_249_900 }, at("2026-12-20"));
  assert.equal(done.status, "refunded");
  assert.equal(done.amountMinor, 0);
  assert.equal(done.text, "Refunded ₹12,499");
  const part = guaranteeRefund({ ...base, refundedMinor: 400_000 }, at("2026-12-20"));
  assert.equal(part.status, "refunded");
  assert.equal(part.amountMinor, 0);
  assert.equal(part.text, "Refunded ₹4,000");
  const started = guaranteeRefund({ ...base, refundStarted: true }, at("2026-12-05"));
  assert.equal(started.status, "due");
  assert.equal(started.canRefund, false);
});

test("canRefund only when the window has closed, nothing is started and an amount is left", () => {
  assert.equal(guaranteeRefund(base, at("2026-07-01")).canRefund, false);
  assert.equal(guaranteeRefund(base, at("2026-12-02")).canRefund, true);
  assert.equal(guaranteeRefund(base, at("2026-12-20")).canRefund, true);
  assert.equal(guaranteeRefund({ ...base, hired: true }, at("2026-12-20")).canRefund, false);
});

test("a score that never went live has no window: nothing is due", () => {
  const r = guaranteeRefund({ ...base, scoreLiveAt: null }, at("2026-12-20"));
  assert.equal(r.status, "not_started");
  assert.equal(r.windowStart, null);
  assert.equal(r.canRefund, false);
});

test("the refund text is in rupees only (a USD fee is converted before it gets here)", () => {
  const r = guaranteeRefund({ ...base, paid: { amountMinor: 1_490_000 } }, at("2026-07-01"));
  assert.equal(r.text, "May expect ₹14,900 refund after 10 Dec 2026");
  assert.equal("currency" in r, false);
});

test("views: upcoming is the next 30 days of refund dates, due now is due plus overdue, and every row is in exactly one status", () => {
  assert.equal(UPCOMING_DAYS, 30);
  const now = at("2026-11-20"); // window of `base` ends 1 Dec, refund date 10 Dec: 20 days away
  const run = guaranteeRefund(base, now);
  assert.equal(inGuaranteeView(run, "upcoming", now), true);
  assert.equal(inGuaranteeView(guaranteeRefund({ ...base, scoreLiveAt: "2026-08-01T05:00:00Z" }, now), "upcoming", now), false); // refund date in Feb 2027
  const due = guaranteeRefund(base, at("2026-12-05"));
  const over = guaranteeRefund(base, at("2026-12-20"));
  assert.equal(inGuaranteeView(due, "due", at("2026-12-05")), true);
  assert.equal(inGuaranteeView(over, "due", at("2026-12-20")), true);
  assert.equal(inGuaranteeView(run, "due", now), false);
  const ne = guaranteeRefund({ ...base, hired: true }, now);
  assert.equal(inGuaranteeView(ne, "not_eligible", now), true);
  assert.equal(inGuaranteeView(guaranteeRefund({ ...base, refundedMinor: 1_249_900 }, now), "refunded", now), true);
  assert.equal(inGuaranteeView(run, "", now), true);
  assert.equal(inGuaranteeView(run, "nonsense", now), true);
});

const target = { gateway: "razorpay", paymentId: "pay_1", paymentAmountMinor: 1_249_900 };
const due = guaranteeRefund(base, at("2026-12-20"));

test("starting a refund: the amount must be exactly what is owed", () => {
  assert.deepEqual(guaranteeRefundDecision(due, target, 1_249_900), { ok: true, amountMinor: 1_249_900 });
  for (const bad of [-1_249_900, 0, 1_249_901, 2_000_000, 12499.5, "1249900", null, undefined, Number.NaN]) {
    const d = guaranteeRefundDecision(due, target, bad);
    assert.equal(d.ok, false, String(bad));
    assert.equal((d as { reason: string }).reason, "bad_amount");
  }
});

test("starting a refund: not while the window runs, not when ended, hired, started or already refunded", () => {
  const cases: [string, GuaranteeRefundStudent, Date][] = [
    ["running", base, at("2026-07-01")],
    ["ended", { ...base, guarantee: "ended", guaranteeWhy: "x" }, at("2026-12-20")],
    ["hired", { ...base, hired: true }, at("2026-12-20")],
    ["started", { ...base, refundStarted: true }, at("2026-12-20")],
    ["refunded", { ...base, refundedMinor: 1_249_900 }, at("2026-12-20")],
  ];
  for (const [name, student, now] of cases) {
    const r = guaranteeRefund(student, now);
    const d = guaranteeRefundDecision(r, target, 1_249_900);
    assert.equal(d.ok, false, name);
    assert.equal((d as { httpStatus: number }).httpStatus, 409, name);
  }
});

test("starting a refund: only a Razorpay payment for the whole amount can go back through Razorpay", () => {
  for (const t of [{ ...target, gateway: "free" }, { ...target, paymentId: null }, { ...target, paymentAmountMinor: 2_499_900 }, null]) {
    const d = guaranteeRefundDecision(due, t, 1_249_900);
    assert.equal(d.ok, false);
    assert.equal((d as { reason: string }).reason, "no_gateway_payment");
  }
});

test("the refund route needs the Accounts write permission and an admin; a read-only or other role is refused", () => {
  const need = requiredPermissions("/api/admin/refunds/guarantee", "POST");
  assert.deepEqual(need, ["transactions:write"]);
  assert.equal(allows(["transactions:read"], need), false);
  assert.equal(allows(["interns:write", "reports:read"], need), false);
  assert.equal(allows(undefined, need), false);
  assert.equal(allows(["transactions:write"], need), true);
  assert.equal(allows(["*"], need), true);
});
