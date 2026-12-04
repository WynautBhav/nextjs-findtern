import { test } from "node:test";
import assert from "node:assert/strict";

import { parseOffer } from "../../offer.ts";
import { currentMonthOf, hoursRefund, hoursRefundKey, hoursRefundRows, monthHours, type HoursHire, type HoursOrder, type HoursSheet } from "./employer-hours-refund.ts";

const TODAY = "2026-12-04";

function hire(i: number, over: Partial<HoursHire> = {}, details: Record<string, unknown> = {}, currency = "INR"): HoursHire {
  const d = { roleTitle: "Designer", duration: "3m", monthlyAmount: currency === "USD" ? 320 : 32_000, monthlyHours: 160, paidLeavesPerMonth: 1, startDate: "2026-11-20", candidateScore: 7.2, ...details };
  return { proposalId: `p${i}`, status: "hired", employerId: `e${i}`, company: `Co ${i}`, fpoc: `Ravi ${i}`, email: `c${i}@co.example`, phone: "+91 98765 43210", candidate: `Asha ${i}`, offer: parseOffer(d, currency), offerDetails: d, currency, hiredAt: "2026-11-18T05:00:00.000Z", ...over };
}
let n = 0;
function monthOrder(h: HoursHire, over: Partial<HoursOrder> = {}): HoursOrder {
  n += 1;
  return { id: `o${n}`, employerId: h.employerId, status: "paid", amountMinor: 3_200_000, currency: h.currency ?? "INR", raw: { notes: { proposalIds: [h.proposalId], paymentMode: "monthly" } }, paidAt: "2026-11-19T05:00:00.000Z", ...over };
}
/** A sheet for month 1 (20 Nov to 19 Dec): `present` days of `hours`, then `absent` Absent days. */
function sheet(h: HoursHire, present: number, hours = 8, absent = 0, status = "approved"): HoursSheet {
  const entries: Record<string, unknown>[] = [];
  const day = (k: number) => new Date(Date.UTC(2026, 10, 20 + k)).toISOString().slice(0, 10);
  for (let k = 0; k < present; k += 1) entries.push({ date: day(k), status: "Present", hours });
  for (let k = present; k < present + absent; k += 1) entries.push({ date: day(k), status: "Absent" });
  return { proposalId: h.proposalId, status, periodStart: "2026-11-20T00:00:00.000Z", periodEnd: "2026-12-19T00:00:00.000Z", entries };
}

test("money rule: (expected − worked − paid leave) × charge ÷ expected, never more than the charge", () => {
  // The sketch: 160 h booked, 100 h worked, ₹200 an hour (₹32,000 a month) → 60 h × ₹200 = ₹12,000.
  assert.deepEqual(hoursRefund({ expectedHours: 160, workedHours: 100, paidLeaveHours: 0, paidMinor: 3_200_000 }), { balanceHours: 60, rateMinor: 20_000, refundMinor: 1_200_000 });
  // Paid leave counts as hours: 100 worked + 8 leave → 52 h.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 100, paidLeaveHours: 8, paidMinor: 3_200_000 }).refundMinor, 1_040_000);
  // Worked more than booked: negative balance, no refund.
  const over = hoursRefund({ expectedHours: 160, workedHours: 170, paidLeaveHours: 0, paidMinor: 3_200_000 });
  assert.equal(over.balanceHours, -10);
  assert.equal(over.refundMinor, 0);
  // Exactly booked: zero.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 152, paidLeaveHours: 8, paidMinor: 3_200_000 }).refundMinor, 0);
  // Nothing worked: the whole charge, no more.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 0, paidLeaveHours: 0, paidMinor: 3_200_000 }).refundMinor, 3_200_000);
  // Unpaid month or no booked hours: nothing to give back.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 0, paidLeaveHours: 0, paidMinor: null }).refundMinor, 0);
  assert.equal(hoursRefund({ expectedHours: 0, workedHours: 0, paidLeaveHours: 0, paidMinor: 3_200_000 }).refundMinor, 0);
  // A discounted month refunds at its own rate (₹27,200 for 160 h → ₹170/h): 10 h short → ₹1,700.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 150, paidLeaveHours: 0, paidMinor: 2_720_000 }).refundMinor, 170_000);
  // Fractional hours round to the paisa, not to the hour.
  assert.equal(hoursRefund({ expectedHours: 160, workedHours: 159.5, paidLeaveHours: 0, paidMinor: 3_200_000 }).refundMinor, 10_000);
});

test("current month: the engagement month holding today; the last one after the end; null before the start", () => {
  assert.equal(currentMonthOf("2026-11-20", 3, "2026-12-04")?.k, 1);
  assert.equal(currentMonthOf("2026-11-20", 3, "2026-12-20")?.k, 2);
  assert.equal(currentMonthOf("2026-09-01", 2, "2026-12-04")?.k, 2);
  assert.equal(currentMonthOf("2026-12-10", 3, "2026-12-04"), null);
  assert.equal(currentMonthOf(null, 3, "2026-12-04"), null);
  assert.deepEqual(currentMonthOf("2026-11-20", 3, "2026-11-20")?.period, { start: "2026-11-20", end: "2026-12-19" });
});

test("month hours: approved sheets only, a day counted once, the weakest sheet names the month", () => {
  const h = hire(1);
  const p = { start: "2026-11-20", end: "2026-12-19" };
  assert.deepEqual(monthHours([sheet(h, 10)], p), { workedHours: 80, leaveHours: 0, label: "Approved", final: true });
  // Same days in two approved sheets: once.
  assert.equal(monthHours([sheet(h, 10), sheet(h, 10)], p).workedHours, 80);
  // A submitted sheet's hours are not final.
  const pending = monthHours([sheet(h, 10, 8, 0, "submitted")], p);
  assert.equal(pending.workedHours, 0);
  assert.equal(pending.label, "Submitted");
  assert.equal(pending.final, false);
  // Approved + draft: draft names it, not final.
  assert.equal(monthHours([sheet(h, 10), { ...sheet(h, 2, 8, 0, "draft"), periodStart: "2026-12-10T00:00:00.000Z" }], p).label, "Draft");
  assert.equal(monthHours([], p).label, "Not submitted");
  // Hours outside the month are left out; a 0-hour Present day is the legacy 8 h day.
  assert.equal(monthHours([sheet(h, 2, 0)], p).workedHours, 16);
});

test("a row: sketch columns and the refund, paid leave capped at the offer's days", () => {
  const h = hire(1, {}, { paidLeavesPerMonth: 1 });
  // 12 days × 8 h = 96 h worked, 3 Absent days (24 h) of which 1 day (8 h) is paid leave → 160 − 104 = 56 h × ₹200.
  const [row] = hoursRefundRows([h], [sheet(h, 12, 8, 3)], [monthOrder(h)], [], TODAY);
  assert.equal(row.company, "Co 1");
  assert.equal(row.fpoc, "Ravi 1");
  assert.equal(row.band, "Cappuccino");
  assert.equal(row.month, 1);
  assert.equal(row.timesheet, "Approved");
  assert.equal(row.paidMinor, 3_200_000);
  assert.equal(row.expectedHours, 160);
  assert.equal(row.workedHours, 96);
  assert.equal(row.paidLeaveHours, 8);
  assert.equal(row.paidLeaveLeftDays, 0);
  assert.equal(row.balanceHours, 56);
  assert.equal(row.rateMinor, 20_000);
  assert.equal(row.refundMinor, 1_120_000);
  assert.equal(row.state, "refund");
  assert.equal(row.orderRowId, "o" + n);
});

test("states: not paid, waiting, none, refunded (here or as a credit), not started; full time and ended hires are out", () => {
  const a = hire(1);
  assert.equal(hoursRefundRows([a], [sheet(a, 5)], [], [], TODAY)[0].state, "not_paid");
  const b = hire(2);
  assert.equal(hoursRefundRows([b], [sheet(b, 5, 8, 0, "submitted")], [monthOrder(b)], [], TODAY)[0].state, "waiting");
  const c = hire(3);
  const none = hoursRefundRows([c], [sheet(c, 20, 8)], [monthOrder(c)], [], TODAY)[0];
  assert.equal(none.state, "none");
  assert.equal(none.refundMinor, 0);
  const d = hire(4);
  const o = monthOrder(d, { raw: { notes: { proposalIds: ["p4"], paymentMode: "monthly" }, refunds: [{ id: `manual_${hoursRefundKey("p4", 1)}`, amountMinor: 100, status: "processed" }] } });
  assert.equal(hoursRefundRows([d], [sheet(d, 5)], [o], [], TODAY)[0].state, "refunded");
  const e = hire(5);
  assert.equal(hoursRefundRows([e], [sheet(e, 5)], [monthOrder(e)], [{ proposalId: "p5", monthIndex: 1, status: "rolled_over" }], TODAY)[0].state, "refunded");
  // A pending credit does not block: the refund settles it.
  const e2 = hire(55);
  assert.equal(hoursRefundRows([e2], [sheet(e2, 5)], [monthOrder(e2)], [{ proposalId: "p55", monthIndex: 1, status: "pending" }], TODAY)[0].state, "refund");
  const f = hire(6, {}, { startDate: "2026-12-20" });
  assert.equal(hoursRefundRows([f], [], [], [], TODAY)[0].state, "not_started");
  const ft = hire(7, {}, { fullTime: { annualCtc: 600000 } });
  const ended = hire(8, { status: "completed" });
  assert.equal(hoursRefundRows([ft, ended].filter((x) => x.offer.fullTime || x.status !== "hired"), [], [], [], TODAY).length, 0);
});

test("a refused or pending order pays nothing; a USD hire stays in dollars", () => {
  const a = hire(1);
  assert.equal(hoursRefundRows([a], [sheet(a, 5)], [monthOrder(a, { status: "created" })], [], TODAY)[0].state, "not_paid");
  const u = hire(2, {}, {}, "USD");
  const [row] = hoursRefundRows([u], [sheet(u, 10)], [monthOrder(u, { amountMinor: 32_000, currency: "USD" })], [], TODAY);
  assert.equal(row.currency, "USD");
  assert.equal(row.paidMinor, 32_000);
  assert.equal(row.refundMinor, 16_000); // 80 of 160 h worked → half of $320
});

test("24 hires over 6 companies: refunds first, biggest first; each row only its own company's orders", () => {
  const hires: HoursHire[] = [];
  const sheets: HoursSheet[] = [];
  const orders: HoursOrder[] = [];
  for (let i = 1; i <= 24; i += 1) {
    const h = hire(i, { employerId: `e${i % 6}`, company: `Co ${i % 6}` });
    hires.push(h);
    sheets.push(sheet(h, i % 21, 8, 0, i % 5 === 0 ? "submitted" : "approved"));
    if (i % 7 !== 0) orders.push(monthOrder(h));
  }
  const rows = hoursRefundRows(hires, sheets, orders, [], TODAY);
  assert.equal(rows.length, 24);
  const states = rows.map((r) => r.state);
  assert.equal(states.filter((s) => s === "not_paid").length, 3); // 7, 14, 21
  assert.ok(states.filter((s) => s === "waiting").length >= 4);
  // Order: every refund before any other state, refunds biggest first.
  const firstOther = states.findIndex((s) => s !== "refund");
  assert.ok(states.slice(firstOther).every((s) => s !== "refund"));
  const refunds = rows.filter((r) => r.state === "refund").map((r) => r.refundMinor);
  assert.deepEqual(refunds, [...refunds].sort((a, b) => b - a));
  // Hire 1 (Co 1, 1 day worked): 152 h short → ₹30,400. Not 1-of-1: Co 1 has 4 hires, each its own figure.
  const p1 = rows.find((r) => r.proposalId === "p1")!;
  assert.equal(p1.refundMinor, 3_040_000);
  assert.equal(rows.filter((r) => r.employerId === "e1").length, 4);
  assert.equal(new Set(rows.filter((r) => r.employerId === "e1" && r.state === "refund").map((r) => r.refundMinor)).size, rows.filter((r) => r.employerId === "e1" && r.state === "refund").length);
});

test("an unfinished month is never a refund: days still to come are not 'not worked'", () => {
  const h = hire(1);
  // Only the first week approved (20 to 26 Nov), 40 h: Part approved, waiting, not a 75% refund.
  const week = { ...sheet(h, 5), periodEnd: "2026-11-26T00:00:00.000Z" };
  const [row] = hoursRefundRows([h], [week], [monthOrder(h)], [], TODAY);
  assert.equal(row.timesheet, "Part approved");
  assert.equal(row.state, "waiting");
  assert.equal(row.refundMinor, 0);
  // Two weekly sheets that together cover the month: final.
  const p = { start: "2026-11-20", end: "2026-12-19" };
  assert.equal(monthHours([week, { ...sheet(h, 0), periodStart: "2026-11-27T00:00:00.000Z" }], p).final, true);
  // Already past the booked hours mid-month: No refund required straight away.
  const h2 = hire(2);
  const over = { ...sheet(h2, 7, 24), periodEnd: "2026-11-26T00:00:00.000Z" };
  assert.equal(hoursRefundRows([h2], [over], [monthOrder(h2)], [], TODAY)[0].state, "none");
});

test("last month stays on the row while its refund is open; then the row moves on", () => {
  const h = hire(1, {}, { startDate: "2026-10-20" }); // month 1: 20 Oct to 19 Nov; month 2 holds today
  const o1 = monthOrder(h);
  const o2 = monthOrder(h, { paidAt: "2026-11-19T06:00:00.000Z" });
  const m1 = { proposalId: "p1", status: "approved", periodStart: "2026-10-20T00:00:00.000Z", periodEnd: "2026-11-19T00:00:00.000Z", entries: [{ date: "2026-10-20", status: "Present", hours: 8 }] };
  const open = hoursRefundRows([h], [m1], [o1, o2], [], TODAY)[0];
  assert.equal(open.month, 1);
  assert.equal(open.state, "refund");
  assert.equal(open.orderRowId, o1.id); // month 1's own order, not month 2's
  // Month 1 refunded: the row shows month 2 (its sheet not in yet).
  const done = { ...o1, raw: { ...(o1.raw as object), refunds: [{ id: `manual_${hoursRefundKey("p1", 1)}`, amountMinor: 100, status: "processed" }] } };
  const moved = hoursRefundRows([h], [m1], [done, o2], [], TODAY)[0];
  assert.equal(moved.month, 2);
  assert.equal(moved.state, "waiting");
  // A month with nothing to give back never holds the row.
  const full = { ...m1, entries: Array.from({ length: 21 }, (_, k) => ({ date: new Date(Date.UTC(2026, 9, 20 + k)).toISOString().slice(0, 10), status: "Present", hours: 8 })) };
  assert.equal(hoursRefundRows([h], [full], [o1, o2], [], TODAY)[0].month, 2);
});
