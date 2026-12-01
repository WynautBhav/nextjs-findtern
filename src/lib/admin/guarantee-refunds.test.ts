import assert from "node:assert/strict";
import { test } from "node:test";

import { guaranteeRefund, type GuaranteeRefundStudent } from "../guarantee-refund.ts";
import { toCsv } from "./csv.ts";
import { guaranteeRefundColumns, guaranteeTotals, rowsInView, type GuaranteeRefundRow } from "./guarantee-refunds.ts";

const base: GuaranteeRefundStudent = {
  scoreLiveAt: "2026-06-01T05:00:00Z",
  paid: { amountMinor: 1_249_900, currency: "INR" },
  refundedMinor: 0,
  refundStarted: false,
  guarantee: "active",
  guaranteeWhy: null,
  hired: false,
};
const now = new Date("2026-12-05T06:00:00Z");
const row = (id: string, over: Partial<GuaranteeRefundStudent> = {}, at: Date = now): GuaranteeRefundRow => {
  const student = { ...base, ...over };
  return { internId: id, name: `Student ${id}`, email: `${id}@x.test`, paid: student.paid, target: null, result: guaranteeRefund(student, at) };
};
const rows = [
  row("a"), // due (window closed 1 Dec, refund date 10 Dec)
  row("b", { scoreLiveAt: "2026-06-20T05:00:00Z" }), // running, refund date 29 Dec: upcoming
  row("c", { scoreLiveAt: "2026-09-01T05:00:00Z" }), // running, refund date in March: not upcoming
  row("d", { scoreLiveAt: "2026-01-10T05:00:00Z" }), // overdue
  row("e", { guarantee: "ended", guaranteeWhy: "4 offers missed (4 turned down)" }),
  row("f", { guarantee: "none", guaranteeWhy: "Joined with a college code" }),
  row("g", { hired: true }),
  row("h", { refundedMinor: 1_249_900 }),
  row("i", { paid: { amountMinor: 14_900, currency: "USD" }, scoreLiveAt: "2026-06-01T05:00:00Z" }), // a dollar student, due
];

test("each view keeps exactly the rows the tile counts, and the views never lose a row", () => {
  const ids = (v: string) => rowsInView(rows, v, now).map((r) => r.internId);
  assert.deepEqual(ids("due"), ["a", "d", "i"]);
  assert.deepEqual(ids("upcoming"), ["b"]);
  assert.deepEqual(ids("not_eligible"), ["e", "f", "g"]);
  assert.deepEqual(ids("refunded"), ["h"]);
  assert.equal(ids("").length, rows.length);
  // statuses partition the list: running rows are the only ones outside every named view besides upcoming's far end
  const named = new Set(["due", "upcoming", "not_eligible", "refunded"].flatMap(ids));
  assert.deepEqual(rows.map((r) => r.internId).filter((i) => !named.has(i)), ["c"]);
});

test("totals per view: counts and money in rupees and dollars apart, equal to the rows the view lists", () => {
  const t = guaranteeTotals(rows, now);
  assert.deepEqual([t.due.count, t.due.inrMinor, t.due.usdMinor], [3, 2_499_800, 14_900]);
  assert.deepEqual([t.upcoming.count, t.upcoming.inrMinor], [1, 1_249_900]);
  assert.deepEqual([t.not_eligible.count, t.not_eligible.inrMinor], [3, 0]); // nothing is owed to them
  assert.equal(t.refunded.count, 1);
  for (const v of ["due", "upcoming", "not_eligible", "refunded"] as const) assert.equal(t[v].count, rowsInView(rows, v, now).length);
});

test("the CSV carries what the list shows: amounts in major units, India days, status and the reason", () => {
  const csv = toCsv(rowsInView(rows, "", now), guaranteeRefundColumns());
  const lines = csv.replace(/^﻿/, "").split("\r\n").filter(Boolean);
  const head = lines[0].split(",");
  assert.deepEqual(head, ["Student", "Email", "Paid", "Currency", "Window starts", "Window ends", "Refund date", "Status", "Reason", "Refund owed", "Note"]);
  assert.equal(lines.length, rows.length + 1);
  const a = lines[1].split(",");
  assert.deepEqual(a.slice(2, 10), ["12499.00", "INR", "2026-06-01", "2026-12-01", "2026-12-10", "Due", "", "12499.00"]);
  assert.match(lines[5], /Not eligible,4 offers missed \(4 turned down\),0\.00/);
});
