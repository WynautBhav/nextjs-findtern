import test from "node:test";
import assert from "node:assert/strict";

import { toCsv } from "../csv.ts";
import { approvedTotals, SHEET_CSV_COLUMNS, sheetCsvRows, sheetTotals, sheetViews } from "./stipend-sheets.ts";

const person = { name: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210" };
const sheets = sheetViews([
  // Out of order on purpose: the window lists the oldest period first.
  { id: "s2", periodStart: new Date("2026-11-04T00:00:00Z"), periodEnd: new Date("2026-11-06T23:59:59.999Z"), status: "submitted", entries: [{ date: "2026-11-04", status: "Present", hours: 6 }, { date: "2026-11-05", status: "Absent" }] },
  { id: "s1", periodStart: new Date("2026-11-01T00:00:00Z"), periodEnd: new Date("2026-11-03T23:59:59.999Z"), status: "approved", entries: [{ date: "2026-11-01", status: "Present" }, { date: "2026-11-02", status: "Fixed off" }, { date: "2026-11-03", status: "Present", hours: 4, note: "half day, \"visit\"" }] },
]);

test("sheets are listed oldest first with one day per calendar day, unfilled days kept", () => {
  assert.deepEqual(sheets.map((s) => s.id), ["s1", "s2"]);
  assert.equal(sheets[0].days.length, 3);
  assert.equal(sheets[1].days.length, 3);
  assert.equal(sheets[1].days[2].status, "");
});

test("only Present days carry hours; a Present day with none is the 8-hour day", () => {
  assert.deepEqual(sheets[0].days.map((d) => d.hours), [8, 0, 4]);
  assert.deepEqual(sheetTotals(sheets[0].days), { present: 2, absent: 0, off: 1, unfilled: 0, hours: 12 });
  assert.deepEqual(sheetTotals(sheets[1].days), { present: 1, absent: 1, off: 0, unfilled: 1, hours: 6 });
});

test("approved totals count approved sheets only, not the submitted one", () => {
  assert.deepEqual(approvedTotals(sheets), { sheets: 1, present: 2, hours: 12 });
});

test("the CSV is exactly the days on screen: same sheets, same order, same hours, contact columns first", () => {
  const rows = sheetCsvRows(person, sheets);
  assert.equal(rows.length, sheets.reduce((n, s) => n + s.days.length, 0));
  const lines = toCsv(rows, SHEET_CSV_COLUMNS).replace("﻿", "").trim().split("\r\n");
  assert.equal(lines[0], "Intern,Email,Phone,Period start,Period end,Sheet status,Date,Day status,Hours,Note");
  assert.equal(lines.length, 1 + rows.length);
  assert.equal(lines[1], "Asha Rao,asha@example.com,+91 98765 43210,2026-11-01,2026-11-03,approved,2026-11-01,Present,8,");
  assert.equal(lines[3], 'Asha Rao,asha@example.com,+91 98765 43210,2026-11-01,2026-11-03,approved,2026-11-03,Present,4,"half day, ""visit"""');
  assert.equal(lines[6], "Asha Rao,asha@example.com,+91 98765 43210,2026-11-04,2026-11-06,submitted,2026-11-06,Not filled,0,");
});

test("a missing email or phone exports as an empty cell, not the word undefined", () => {
  const lines = toCsv(sheetCsvRows({ name: "No Contact", email: null, phone: null }, sheets.slice(0, 1)), SHEET_CSV_COLUMNS).trim().split("\r\n");
  assert.ok(lines[1].startsWith("No Contact,,,2026-11-01"));
});
