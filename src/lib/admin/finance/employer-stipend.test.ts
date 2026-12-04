import { test } from "node:test";
import assert from "node:assert/strict";

import { parseOffer, todayIst } from "../../offer.ts";
import { settledOrders } from "../../refund-accounting.ts";
import { addMonthsIso, employerSide } from "../stipend-dues.ts";
import { consolidateInr } from "../billing/currency.ts";
import { payoutHeat } from "../payout-heat.ts";
import {
  STIPEND_COLUMNS,
  STIPEND_HEADER,
  STIPEND_STATUSES,
  receivedOf,
  stipendCsv,
  stipendNudge,
  stipendRows,
  stipendStatus,
  stipendSummary,
  timesheetLine,
  cycleSheet,
  dueInRange,
  type StipendHire,
  type StipendOrder,
} from "./employer-stipend.ts";

const TODAY = "2026-12-04";

type OfferOver = Record<string, unknown>;
function hire(i: number, startDate: string, over: Partial<StipendHire> = {}, offer: OfferOver = {}, currency = "INR"): StipendHire {
  const details = { roleTitle: "Designer", duration: "6m", monthlyAmount: currency === "USD" ? 160 : 16_000, startDate, candidateScore: 7.2, ...offer };
  return { proposalId: `p${i}`, status: "hired", employerId: `e${i}`, company: `Co ${i}`, email: `c${i}@co.example`, phone: "+91 98765 43210", candidate: `Asha ${i}`, offer: parseOffer(details, currency), hiredAt: "2026-11-03T05:00:00.000Z", timesheet: null, ...over };
}
let n = 0;
function order(employerId: string, notes: Record<string, unknown>, over: Partial<StipendOrder> = {}): StipendOrder {
  n += 1;
  return { id: `o${n}`, employerId, status: "paid", amountMinor: 1_600_000, currency: "INR", raw: { notes }, paidAt: "2026-11-05T05:00:00.000Z", ...over };
}
/** Month 1 paid up front for the hire: the next month falls due `start + 1 month`. */
const monthOne = (h: StipendHire, over: Partial<StipendOrder> = {}) => order(h.employerId, { proposalIds: [h.proposalId], paymentMode: "monthly" }, over);

/** 24 monthly-prepaid hires over every status (start dates chosen so month 2 falls on the day named). */
function fixture() {
  const hires: StipendHire[] = [];
  const orders: StipendOrder[] = [];
  // Next due = start + 1 month. 6 overdue, 4 due today, 8 this week (today+1..today+6), 6 later.
  const starts = [
    ...["2026-10-01", "2026-10-15", "2026-10-20", "2026-10-31", "2026-11-01", "2026-11-03"], // overdue
    ...Array(4).fill("2026-11-04"), // due today
    ...["2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-10", "2026-11-05"], // this week
    ...["2026-11-11", "2026-11-20", "2026-12-01", "2026-12-04", "2027-01-04", "2026-11-30"], // upcoming
  ];
  starts.forEach((s, k) => {
    const h = hire(k + 1, s);
    hires.push(h);
    orders.push(monthOne(h));
  });
  return { hires, orders };
}

test("status: overdue, due today, this week (today to today+6), upcoming", () => {
  assert.equal(stipendStatus("2026-12-03", TODAY), "overdue");
  assert.equal(stipendStatus("2026-12-04", TODAY), "due");
  assert.equal(stipendStatus("2026-12-05", TODAY), "week");
  assert.equal(stipendStatus("2026-12-10", TODAY), "week");
  assert.equal(stipendStatus("2026-12-11", TODAY), "upcoming");
  assert.equal(stipendStatus(null, TODAY), "upcoming");
  assert.equal(stipendStatus("not a date", TODAY), "upcoming");
});

test("status: the India day decides, not the UTC day (18:45 UTC is already the next IST day)", () => {
  const late = todayIst(new Date("2026-12-04T18:45:00Z")); // 00:15 IST on the 5th
  const early = todayIst(new Date("2026-12-04T18:29:00Z")); // 23:59 IST on the 4th
  assert.equal(late, "2026-12-05");
  assert.equal(early, "2026-12-04");
  assert.equal(stipendStatus("2026-12-04", late), "overdue");
  assert.equal(stipendStatus("2026-12-04", early), "due");
  assert.equal(stipendStatus("2026-12-11", late), "week");
  assert.equal(stipendStatus("2026-12-11", early), "upcoming");
});

test("24 hires: every status, nothing lost, nothing double counted", () => {
  const { hires, orders } = fixture();
  const rows = stipendRows(hires, orders, TODAY);
  assert.equal(rows.length, 24);
  const s = stipendSummary(rows);
  assert.deepEqual(s.counts, { overdue: 6, due: 4, week: 8, upcoming: 6 });
  assert.equal(s.total, 24);
  for (const st of STIPEND_STATUSES) assert.ok(s.counts[st] > 0, st);
  assert.equal(new Set(rows.map((r) => r.proposalId)).size, 24);
  // Each row: 6 months of Rs 16,000 = Rs 96,000, one month received, five to come.
  for (const r of rows) {
    assert.equal(r.totalMinor, 9_600_000);
    assert.equal(r.receivedMinor, 1_600_000);
    assert.equal(r.remainingMinor, 8_000_000);
    assert.equal(r.months, 6);
    assert.equal(r.band, "Cappuccino");
    assert.equal(r.nextDueOn, addMonthsIso(hires.find((h) => h.proposalId === r.proposalId)!.offer.startDate, 1));
  }
  assert.deepEqual(s.toReceive, { inr: 24 * 8_000_000, usd: 0 });
});

test("totals reconcile with employerSide, the money tree's source (received, remaining, upcoming)", () => {
  const { hires, orders } = fixture();
  // A second payment for some hires, and one hire paid in full (it must drop out of the rows but not break the sums).
  const extra = hires.slice(0, 8).map((h) => order(h.employerId, { proposalIds: [h.proposalId], purpose: "employer_monthly_payment" }));
  const full = hire(99, "2026-11-01");
  const all = [...orders, ...extra, order(full.employerId, { proposalIds: [full.proposalId], paymentMode: "total" }, { amountMinor: 9_600_000 })];
  const rows = stipendRows([...hires, full], all, TODAY);
  assert.equal(rows.length, 24);

  let received = 0;
  let remaining = 0;
  for (const h of hires) {
    const side = employerSide(h.proposalId, h.offer, settledOrders(all.filter((o) => o.employerId === h.employerId)), h.hiredAt);
    const r = rows.find((x) => x.proposalId === h.proposalId)!;
    assert.equal(r.receivedMinor, side.paidInFull ? side.totalMinor : side.monthlyMinor * side.paidMonths);
    assert.equal(r.receivedMinor, receivedOf(side));
    assert.equal(r.remainingMinor, side.dueMinor);
    assert.equal(r.monthlyMinor, side.monthlyMinor);
    assert.equal(r.nextDueOn, side.nextDueOn);
    received += r.receivedMinor;
    remaining += r.remainingMinor;
  }
  const s = stipendSummary(rows);
  assert.equal(s.received.inr, received);
  assert.equal(s.toReceive.inr, remaining);
  // Eight hires paid two months: 2 x 16,000 received, 4 x 16,000 to come.
  assert.equal(rows.filter((r) => r.receivedMinor === 3_200_000).length, 8);
  assert.equal(rows.filter((r) => r.remainingMinor === 6_400_000).length, 8);
});

test("a USD hire stays in dollars; heat reads the INR equivalent at the fixed rate", () => {
  const { hires, orders } = fixture();
  const us = hire(50, "2026-11-04", {}, {}, "USD");
  const o = monthOne(us, { amountMinor: 16_000, currency: "USD" });
  const rows = stipendRows([...hires, us], [...orders, o], TODAY);
  const r = rows.find((x) => x.proposalId === "p50")!;
  assert.equal(r.currency, "USD");
  assert.equal(r.monthlyMinor, 16_000);
  assert.equal(r.receivedMinor, 16_000);
  assert.equal(r.remainingMinor, 80_000);
  assert.equal(r.status, "due");
  const inrMinor = consolidateInr({ inr: 0, usd: 16_000 }).minor;
  assert.equal(inrMinor, 1_600_000);
  assert.deepEqual(r.heat, payoutHeat({ open: true, dueDay: "2026-12-04", amountInrMinor: inrMinor }, TODAY));
  // Cents taken as paise would score lower: the conversion is what counts.
  assert.notEqual(r.heat.score, payoutHeat({ open: true, dueDay: "2026-12-04", amountInrMinor: 16_000 }, TODAY)!.score);
  // Same due day and a $160 month = a Rs 16,000 month: same heat.
  assert.equal(r.heat.score, rows.find((x) => x.proposalId === "p7")!.heat.score);
  const s = stipendSummary(rows);
  assert.deepEqual(s.toReceive, { inr: 24 * 8_000_000, usd: 80_000 });
  assert.deepEqual(s.received, { inr: 24 * 1_600_000, usd: 16_000 });
  assert.equal(s.total, 25);
});

test("excluded: paid in full, all months paid, full-time, not a running hire", () => {
  const { hires, orders } = fixture();
  const full = hire(60, "2026-11-01");
  const done = hire(61, "2026-06-01", {}, { duration: "2m" });
  const ft = hire(62, "2026-11-01", {}, { fullTimeOffer: { annualCtc: 1_200_000, jobTitle: "Engineer" } });
  const finished = hire(63, "2026-11-01", { status: "completed" });
  const pending = hire(64, "2026-11-01", { status: "accepted" });
  const extra = [
    order(full.employerId, { proposalIds: [full.proposalId], paymentMode: "total" }),
    monthOne(done),
    order(done.employerId, { proposalIds: [done.proposalId], purpose: "employer_monthly_payment" }),
    monthOne(ft),
    monthOne(finished),
    monthOne(pending),
  ];
  const rows = stipendRows([...hires, full, done, ft, finished, pending], [...orders, ...extra], TODAY);
  const ids = new Set(rows.map((r) => r.proposalId));
  for (const id of ["p60", "p61", "p62", "p63", "p64"]) assert.ok(!ids.has(id), id);
  assert.equal(rows.length, 24);
});

test("no due date: the hire still owes, shows Upcoming with no date and the no-date heat line", () => {
  const h = hire(70, "2026-11-04");
  // No order at all: the plan is unknown, so there is no next due day.
  const r = stipendRows([h], [], TODAY)[0];
  assert.equal(r.nextDueOn, null);
  assert.equal(r.status, "upcoming");
  assert.equal(r.remainingMinor, 9_600_000);
  assert.equal(r.receivedMinor, 0);
  assert.match(r.heat.why, /No pay date/);
  assert.equal(r.lastPaid, null);
  assert.equal(stipendCsv(r).upcoming, "Month 1 (2026-11-04 to 2026-12-03): ₹16,000 due Not set");
});

test("last paid: the order's own amount when it paid for this hire alone, the monthly amount when it paid for several", () => {
  const a = hire(80, "2026-11-04", { employerId: "shared" });
  const b = hire(81, "2026-11-04", { employerId: "shared" });
  const c = hire(82, "2026-11-04", { employerId: "solo" });
  const orders = [
    // Two hires on one checkout (with GST the order is bigger than the sum of months: it still reads as the monthly amount).
    order("shared", { proposalIds: [a.proposalId, b.proposalId], paymentMode: "monthly" }, { amountMinor: 3_776_000, paidAt: "2026-11-05T05:00:00.000Z" }),
    // c alone: an older and a newer month; the newer one is the last paid.
    order("solo", { proposalIds: [c.proposalId], paymentMode: "monthly" }, { amountMinor: 1_888_000, paidAt: "2026-10-05T05:00:00.000Z" }),
    order("solo", { proposalIds: [c.proposalId], purpose: "employer_monthly_payment" }, { amountMinor: 1_900_000, paidAt: "2026-11-30T05:00:00.000Z" }),
    // An unpaid order never counts.
    order("solo", { proposalIds: [c.proposalId], purpose: "employer_monthly_payment" }, { status: "created", amountMinor: 1_700_000, paidAt: null }),
  ];
  const rows = stipendRows([a, b, c], orders, TODAY);
  const byId = Object.fromEntries(rows.map((r) => [r.proposalId, r]));
  assert.equal(byId.p80.lastPaid?.amountMinor, 1_600_000);
  assert.equal(byId.p81.lastPaid?.amountMinor, 1_600_000);
  assert.equal(byId.p80.receivedMinor, 1_600_000);
  assert.equal(byId.p82.lastPaid?.amountMinor, 1_900_000);
  assert.equal(byId.p82.lastPaid?.paidAt, "2026-11-30T05:00:00.000Z");
  assert.equal(byId.p82.receivedMinor, 3_200_000);
});

test("a post-paid hire: months come from its due-month orders; the fee-only order is not a stipend payment", () => {
  const h = hire(90, "2026-11-10");
  const feeOnly = order(h.employerId, { proposalIds: [h.proposalId], paymentMode: "hiring_fee" }, { amountMinor: 500_000 });
  const withMonth1 = order(h.employerId, { proposalIds: [h.proposalId], paymentMode: "hiring_fee", firstMonthProposalIds: [h.proposalId] }, { amountMinor: 2_100_000 });
  const none = stipendRows([h], [feeOnly], TODAY)[0];
  assert.equal(none.receivedMinor, 0);
  assert.equal(none.lastPaid, null);
  assert.equal(none.nextDueOn, "2026-12-08"); // Month 1: 10 Dec pay day, 2 days earlier.
  assert.equal(none.status, "week");
  const one = stipendRows([h], [withMonth1], TODAY)[0];
  assert.equal(one.receivedMinor, 1_600_000);
  assert.equal(one.lastPaid?.amountMinor, 2_100_000);
  assert.equal(one.nextDueOn, "2027-01-08");
  assert.equal(one.status, "upcoming");
});

test("a refunded order still counts as paid coverage, as it does in the money tree", () => {
  const h = hire(95, "2026-11-04");
  const o = monthOne(h, { status: "refunded", raw: { notes: { proposalIds: ["p95"], paymentMode: "monthly" }, refunds: [{ id: "r1", amountMinor: 1_600_000, status: "processed" }] } });
  const r = stipendRows([h], [o], TODAY)[0];
  assert.equal(r.receivedMinor, 1_600_000);
  assert.equal(r.remainingMinor, 8_000_000);
});

test("timesheet line: status and period, or None yet", () => {
  assert.equal(timesheetLine(null), "None yet");
  assert.equal(timesheetLine({ status: "approved", periodStart: "2026-11-03T18:30:00.000Z", periodEnd: "2026-12-03T18:29:59.000Z" }), "Approved · 4 Nov to 3 Dec");
  assert.equal(timesheetLine({ status: "submitted", periodStart: "2026-11-30T18:30:00.000Z", periodEnd: "2026-11-30T18:30:00.000Z" }), "Submitted · 1 Dec");
  assert.equal(timesheetLine({ status: "needs_changes", periodStart: "2026-11-01T00:00:00.000Z", periodEnd: "2026-11-07T00:00:00.000Z" }), "Needs changes · 1 Nov to 7 Nov");
  const h = hire(96, "2026-11-04", { timesheet: { status: "draft", periodStart: "2026-11-04T00:00:00.000Z", periodEnd: "2026-12-03T00:00:00.000Z" } });
  assert.equal(stipendRows([h], [monthOne(h)], TODAY)[0].timesheet, "Draft · 4 Nov to 3 Dec");
});

test("the CSV has one column for each column on screen, in the owner's order, with the same headers", () => {
  assert.deepEqual(
    STIPEND_COLUMNS.map((c) => c.header),
    ["Employer / company", "FPOC name", "Heat", "Offer", "Upcoming receipt", "Total received", "Cycle", "Status", "Last paid", "Timesheet", "Action"],
  );
  const { hires, orders } = fixture();
  const r = stipendRows(hires, orders, TODAY)[0];
  const csv = stipendCsv(r);
  assert.deepEqual(
    Object.keys(csv).map((k) => STIPEND_HEADER[k as keyof typeof STIPEND_HEADER]),
    STIPEND_COLUMNS.filter((c) => c.key !== "action").map((c) => c.header),
  );
  assert.equal(csv.offer, "Designer · Asha 1 · Cappuccino");
  assert.equal(csv.cycle, "6 months / ₹96,000 / ₹80,000");
  assert.equal(csv.received, "₹16,000");
  assert.equal(csv.status, "Overdue");
  assert.equal(csv.last, "₹16,000 for Month 1 on 2026-11-05");
});

test("the nudge names the month, the candidate and the due day; no due day, no date", () => {
  const { hires, orders } = fixture();
  const r = stipendRows(hires, orders, TODAY)[0];
  assert.equal(r.paidMonths, 1);
  assert.deepEqual(stipendNudge(r), { title: "Stipend payment due", message: "Month 2 for Asha 1 is due on 1 Nov 2026." });
  const none = stipendRows([hire(70, "2026-11-04")], [], TODAY)[0];
  assert.equal(stipendNudge(none).message, "Month 1 for Asha 70 is due.");
});

test("which month: the next payment names its month and days; the last payment the month(s) it covered", () => {
  const h = hire(1, "2026-11-04", { fpoc: "Ravi Mehta" });
  const o1 = monthOne(h, { paidAt: "2026-11-04T05:00:00.000Z" });
  const o2 = order(h.employerId, { proposalIds: [h.proposalId], paymentMode: "monthly" }, { paidAt: "2026-12-03T05:00:00.000Z" });
  const [r] = stipendRows([h], [o1, o2], TODAY);
  assert.equal(r.fpoc, "Ravi Mehta");
  assert.equal(r.role, "Designer");
  assert.equal(r.paidMonths, 2);
  assert.deepEqual(r.nextMonth, { k: 3, start: "2027-01-04", end: "2027-02-03" });
  assert.equal(r.lastPaidFor, "Month 2");
  assert.match(stipendCsv(r).upcoming, /^Month 3 \(2027-01-04 to 2027-02-03\)/);
  assert.match(stipendCsv(r).last, /for Month 2 on 2026-12-03/);
  assert.equal(stipendCsv(r).fpoc, "Ravi Mehta");
});

test("roll over: a rolled credit of this hire takes the next payment down; pending ones wait; another currency or a used credit never counts", () => {
  const h = hire(1, "2026-11-04", {
    credits: [
      { id: "c1", monthIndex: 1, status: "rolled_over", amountMinor: 300_000, currency: "INR", appliedPaymentId: null },
      { id: "c2", monthIndex: 2, status: "rolled_over", amountMinor: 100_000, currency: "INR", appliedPaymentId: "o9" }, // already used
      { id: "c3", monthIndex: 2, status: "pending", amountMinor: 50_000, currency: "INR", appliedPaymentId: null },
      { id: "c4", monthIndex: 1, status: "rolled_over", amountMinor: 999, currency: "USD", appliedPaymentId: null },
      { id: "c5", monthIndex: 1, status: "dismissed", amountMinor: 70_000, currency: "INR", appliedPaymentId: null },
    ],
  });
  const [r] = stipendRows([h], [monthOne(h)], TODAY);
  assert.equal(r.monthlyMinor, 1_600_000);
  assert.equal(r.credit.rolledMinor, 300_000);
  assert.deepEqual(r.credit.pending, [{ id: "c3", month: 2, amountMinor: 50_000 }]);
  assert.equal(r.nextNetMinor, 1_300_000);
  assert.match(stipendCsv(r).upcoming, /₹13,000 after ₹3,000 credit/);
  // The checkout's own rule: a credit covers the month whole (nothing to pay), or leaves at least ₹1 for the card.
  const big = hire(2, "2026-11-04", { credits: [{ id: "c9", monthIndex: 1, status: "rolled_over", amountMinor: 5_000_000, currency: "INR", appliedPaymentId: null }] });
  assert.equal(stipendRows([big], [monthOne(big)], TODAY)[0].nextNetMinor, 0);
  const near = hire(3, "2026-11-04", { credits: [{ id: "c8", monthIndex: 1, status: "rolled_over", amountMinor: 1_599_950, currency: "INR", appliedPaymentId: null }] });
  assert.equal(stipendRows([near], [monthOne(near)], TODAY)[0].nextNetMinor, 100);
});

test("24 hires: every row carries its own sheets, credits and month (not 1-of-1)", () => {
  const { hires, orders } = fixture();
  hires.forEach((h, i) => {
    h.sheets = Array.from({ length: i % 3 }, (_, k) => ({ id: `s${i}-${k}`, start: "2026-11-04", end: "2026-11-10", status: "approved", days: [] }));
    h.credits = i % 4 === 0 ? [{ id: `c${i}`, monthIndex: 1, status: "rolled_over", amountMinor: 10_000 * (i + 1), currency: "INR", appliedPaymentId: null }] : [];
  });
  const rows = stipendRows(hires, orders, TODAY);
  assert.equal(rows.length, 24);
  for (const r of rows) {
    const i = Number(r.proposalId.slice(1)) - 1;
    assert.equal(r.sheets.length, i % 3);
    assert.equal(r.monthlyMinor - r.nextNetMinor, i % 4 === 0 ? 10_000 * (i + 1) : 0);
    assert.equal(r.nextMonth?.k, 2);
    assert.equal(r.lastPaidFor, "Month 1");
  }
});

test("cycleSheet: the sheet of the upcoming payment's month; else the latest approved; else the latest", () => {
  const sh = (id: string, start: string, end: string, status: string) => ({ id, start, end, status, days: [] });
  const oct = sh("a", "2026-10-24", "2026-11-23", "approved");
  const nov = sh("b", "2026-11-24", "2026-12-23", "approved");
  const dec = sh("c", "2026-12-24", "2027-01-23", "submitted");
  assert.equal(cycleSheet([]), null);
  assert.deepEqual(cycleSheet([oct, nov, dec], { start: "2026-10-24", end: "2026-11-23" }), { sheet: oct, forPayout: true });
  assert.deepEqual(cycleSheet([oct, nov, dec], { start: "2026-12-24", end: "2027-01-23" }), { sheet: dec, forPayout: true });
  assert.deepEqual(cycleSheet([oct, nov, dec], { start: "2027-01-24", end: "2027-02-23" }), { sheet: nov, forPayout: false });
  assert.deepEqual(cycleSheet([oct, nov, dec]), { sheet: nov, forPayout: false });
  assert.deepEqual(cycleSheet([sh("d", "2026-10-01", "2026-10-31", "draft")]), { sheet: sh("d", "2026-10-01", "2026-10-31", "draft"), forPayout: false });
});

test("dueInRange: rows whose next payment falls in From–To, and that money ₹ and $ apart", () => {
  const row = (id: string, nextDueOn: string | null, nextNetMinor: number, currency: "INR" | "USD" = "INR") => ({ proposalId: id, nextDueOn, nextNetMinor, currency });
  const rows = [row("a", "2026-11-30", 100_00), row("b", "2026-12-05", 250_00), row("c", "2026-12-20", 40_00, "USD"), row("d", null, 999_00)];
  const all = dueInRange(rows, "", "");
  assert.equal(all.rows.length, 4);
  const dec = dueInRange(rows, "2026-12-01", "2026-12-31");
  assert.deepEqual(dec.rows.map((r) => r.proposalId), ["b", "c"]);
  assert.equal(dec.due.inr, 250_00);
  assert.equal(dec.due.usd, 40_00);
  assert.deepEqual(dueInRange(rows, "", "2026-12-05").rows.map((r) => r.proposalId), ["a", "b"]);
  assert.deepEqual(dueInRange(rows, "2026-12-06", "").rows.map((r) => r.proposalId), ["c"]);
});
