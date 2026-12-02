import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import type { AdminInvoiceRow } from "../invoice-rows.ts";
import { feeRowOf } from "./candidates.ts";
import { filterInvoices, invoicedFees, invoiceRowOf, invoiceStats, parseInvoiceFilters } from "./intern-invoices.ts";
import { internReport, monthName, reportCsvColumns, reportRange, REPORT_HEADERS, REPORT_KEYS, type PayoutEvent, type ReportEvent } from "./intern-reports.ts";

const fee = (o: Partial<AdminInvoiceRow> & { id: string }): AdminInvoiceRow => ({
  orderId: `o_${o.id}`, amountMinor: 118_000, currency: "INR", status: "paid", createdAt: "2026-11-01T06:00:00Z", paidAt: "2026-11-01T06:00:00Z",
  partyId: `u_${o.id}`, partyName: `Student ${o.id}`, partyEmail: `${o.id}@x.in`, buyer: { name: "x", state: "Rajasthan" }, paidBy: "self", ...o,
});
const MH = { name: "x", state: "Maharashtra" };
const fees = invoicedFees(
  [
    fee({ id: "a", amountMinor: 249_900, paidAt: "2026-11-03T06:00:00Z" }),
    fee({ id: "b", amountMinor: 100_000, buyer: MH, paidBy: "promo", promoCode: "FRESHFREE", discountMinor: 149_900, paidAt: "2026-10-20T06:00:00Z" }),
    fee({ id: "c", amountMinor: 59_000, buyer: MH, paidBy: "college", paidAt: "2026-11-15T06:00:00Z" }),
    fee({ id: "d", amountMinor: 249_900, paidAt: "2026-10-31T19:00:00Z" }), // 1 Nov 00:30 IST
    fee({ id: "e", amountMinor: 118_000, paidAt: "2025-05-01T06:00:00Z" }), // long before the window
    fee({ id: "f", status: "created", paidAt: null }),
  ].map(feeRowOf),
);
const refunds: ReportEvent[] = [
  { at: "2026-11-05T06:00:00Z", minor: 50_000 },
  { at: "2026-10-31T19:00:00Z", minor: 10_000 }, // November in India
  { at: "2024-01-01T00:00:00Z", minor: 99_999 }, // outside
  { at: null, minor: 7 }, // undated: never counted
];
const payouts: PayoutEvent[] = [
  { kind: "stipend", at: "2026-10-10T06:00:00Z", minor: 800_000 },
  { kind: "stipend", at: "2026-11-10T06:00:00Z", minor: 700_000 },
  { kind: "completion_bonus", at: "2026-11-12T06:00:00Z", minor: 100_000 },
  { kind: "payroll", at: "2026-11-30T20:00:00Z", minor: 4_000_000 }, // 1 Dec in India
];
const NOW = new Date("2026-12-02T10:00:00Z");

test("range: past 12 India months by default, a typed range as given, 24 months at most, from after to swapped", () => {
  const d = reportRange({}, NOW);
  assert.equal(d.months.length, 12);
  assert.deepEqual([d.months[0], d.months[11], d.from, d.to, d.clamped], ["2026-01", "2026-12", "2026-01-01", "2026-12-02", false]);
  assert.deepEqual(reportRange({ from: "2026-03-10", to: "2026-05-02" }, NOW).months, ["2026-03", "2026-04", "2026-05"]);
  assert.deepEqual(reportRange({ from: "2026-10-01" }, NOW).months, ["2026-10", "2026-11", "2026-12"]);
  assert.deepEqual(reportRange({ to: "2026-03-31" }, NOW).months.slice(-1), ["2026-03"]);
  const long = reportRange({ from: "2020-01-01", to: "2026-12-01" }, NOW);
  assert.deepEqual([long.months.length, long.months[0], long.from, long.clamped], [24, "2025-01", "2025-01-01", true]);
  assert.deepEqual(reportRange({ from: "2026-05-02", to: "2026-03-10" }, NOW).months, ["2026-03", "2026-04", "2026-05"]);
  assert.equal(reportRange({ from: "junk", to: "2026-13-45" }, NOW).months.length, 12);
});

test("each month is its own India month, with zeros printed as zeros", () => {
  const range = reportRange({ from: "2026-09-01", to: "2026-12-02" }, NOW);
  const { rows } = internReport({ fees, refunds, payouts }, range);
  assert.deepEqual(rows.map((r) => r.month), ["2026-09", "2026-10", "2026-11", "2026-12"]);
  const by = Object.fromEntries(rows.map((r) => [r.month, r]));
  assert.deepEqual(by["2026-09"], { month: "2026-09", feesMinor: 0, gstMinor: 0, promoMinor: 0, refundsMinor: 0, stipendMinor: 0, bonusMinor: 0, payrollMinor: 0, netMinor: 0 });
  assert.equal(by["2026-10"].feesMinor, 100_000);
  assert.equal(by["2026-10"].promoMinor, 149_900);
  assert.equal(by["2026-10"].stipendMinor, 800_000);
  assert.equal(by["2026-11"].feesMinor, 249_900 + 59_000 + 249_900); // a, c and d (d was paid 00:30 IST on 1 Nov)
  assert.equal(by["2026-11"].refundsMinor, 60_000);
  assert.equal(by["2026-11"].stipendMinor, 700_000);
  assert.equal(by["2026-11"].bonusMinor, 100_000);
  assert.equal(by["2026-11"].payrollMinor, 0);
  assert.equal(by["2026-12"].payrollMinor, 4_000_000);
});

test("net = fees received - refunds - stipends - bonuses - payroll, and the total row is the months added up", () => {
  const range = reportRange({ from: "2026-09-01", to: "2026-12-02" }, NOW);
  const { rows, total } = internReport({ fees, refunds, payouts }, range);
  for (const r of [...rows, total]) assert.equal(r.netMinor, r.feesMinor - r.refundsMinor - r.stipendMinor - r.bonusMinor - r.payrollMinor);
  const sum = (k: "feesMinor" | "gstMinor" | "promoMinor" | "refundsMinor" | "stipendMinor" | "bonusMinor" | "payrollMinor" | "netMinor") => rows.reduce((s, r) => s + r[k], 0);
  for (const k of ["feesMinor", "gstMinor", "promoMinor", "refundsMinor", "stipendMinor", "bonusMinor", "payrollMinor", "netMinor"] as const) assert.equal(total[k], sum(k), k);
  assert.equal(total.month, "total");
  assert.equal(total.netMinor, 658_800 - 60_000 - 1_500_000 - 100_000 - 4_000_000);
  assert.ok(total.netMinor < 0);
});

test("fees, GST and promo equal what the Invoices tab shows for the same dates", () => {
  const phones = fees.map((r) => invoiceRowOf(r, null));
  for (const p of [{}, { from: "2026-10-01", to: "2026-11-30" }, { from: "2026-11-02", to: "2026-12-02" }, { from: "2025-01-01", to: "2026-12-02" }]) {
    const range = reportRange(p, NOW);
    const { total } = internReport({ fees, refunds: [], payouts: [] }, range);
    const inv = invoiceStats(filterInvoices(phones, parseInvoiceFilters({ from: range.from, to: range.to })));
    assert.equal(total.feesMinor, inv.totalMinor, JSON.stringify(p));
    assert.equal(total.gstMinor, inv.cgstSgstMinor + inv.igstMinor, JSON.stringify(p));
    assert.equal(total.promoMinor, inv.promoMinor, JSON.stringify(p));
  }
  assert.ok(internReport({ fees, refunds: [], payouts: [] }, reportRange({ from: "2026-10-01", to: "2026-11-30" }, NOW)).total.gstMinor > 0);
});

test("a short window leaves out what was paid outside it, even in a month it touches", () => {
  const range = reportRange({ from: "2026-11-02", to: "2026-11-30" }, NOW);
  const { rows } = internReport({ fees, refunds, payouts }, range);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].feesMinor, 249_900 + 59_000); // d was paid on 1 Nov, before the window
  assert.equal(rows[0].refundsMinor, 50_000);
});

test("CSV is the table's columns: month names, 2 decimals, a Total row", () => {
  const range = reportRange({ from: "2026-10-01", to: "2026-11-30" }, NOW);
  const { rows, total } = internReport({ fees, refunds, payouts }, range);
  assert.equal(monthName("2026-11"), "Nov 2026");
  const lines = toCsv([...rows, total], reportCsvColumns()).replace("﻿", "").split("\r\n");
  assert.equal(lines[0], REPORT_KEYS.map((k) => REPORT_HEADERS[k]).join(","));
  assert.equal(lines[0], "Month,Activation fees received,Of which GST,Promo discount given,Refunds to students,Stipends paid,Completion bonuses paid,Payroll salary paid,Net");
  assert.equal(lines[1], "Oct 2026,1000.00,152.54,1499.00,0.00,8000.00,0.00,0.00,-7000.00");
  assert.equal(lines[3].startsWith("Total,"), true);
});
