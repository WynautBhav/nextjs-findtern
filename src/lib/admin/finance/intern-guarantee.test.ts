import assert from "node:assert/strict";
import { test } from "node:test";

import type { GuaranteeRefundRow } from "../guarantee-refunds.ts";
import { guaranteeRefund } from "../../guarantee-refund.ts";
import { toCsv } from "../csv.ts";
import { guaranteeRowOf } from "./candidates.ts";
import { GUARANTEE_CSV_COLUMNS, guaranteeFinding, guaranteeScreen, guaranteeStrip, parseGuaranteeFilters } from "./intern-guarantee.ts";

const NOW = new Date("2026-12-01T06:00:00Z");
const mk = (id: string, live: string | null, paid: number, over: Partial<Parameters<typeof guaranteeRefund>[0]> = {}) =>
  guaranteeRowOf({
    internId: id, name: `S ${id}`, email: `${id}@x.in`, paid: { amountMinor: paid }, target: null,
    result: guaranteeRefund({ scoreLiveAt: live, paid: { amountMinor: paid }, refundedMinor: 0, refundStarted: false, guarantee: "active" as never, guaranteeWhy: null, hired: false, ...over }, NOW),
  } satisfies GuaranteeRefundRow);

// Two due (one overdue), two running, one refunded, one placed (not eligible), one whose score is not live yet.
const ROWS = [
  mk("a", "2026-01-10T06:00:00Z", 1_249_900), // overdue
  mk("b", "2026-05-28T06:00:00Z", 1_000_000), // due, refund date 8 Dec
  mk("c", "2026-11-20T06:00:00Z", 1_249_900), // running
  mk("d", "2026-10-05T06:00:00Z", 500_000), // running
  mk("e", "2026-01-10T06:00:00Z", 1_249_900, { refundedMinor: 1_249_900 }), // refunded
  mk("f", "2026-01-10T06:00:00Z", 1_249_900, { hired: true }), // not eligible
  mk("g", null, 1_249_900), // not started
];
const ids = (rows: { internId: string }[]) => rows.map((r) => r.internId);

test("setup: the seven rows fall in the statuses the cases below rely on", () => {
  assert.deepEqual(ROWS.map((r) => r.guaranteeStatus), ["overdue", "due", "running", "running", "refunded", "not_eligible", "not_started"]);
});

test("parseGuaranteeFilters keeps only the contract's status values", () => {
  assert.deepEqual(parseGuaranteeFilters({ status: "due", q: " asha " }), { status: "due", q: "asha" });
  assert.deepEqual(parseGuaranteeFilters({ status: "paid" }), { q: "" });
});

test("views: All, Due now, Pending, Completed, each count is the rows it opens", () => {
  const all = guaranteeScreen(ROWS, parseGuaranteeFilters({}));
  assert.equal(all.rows.length, 7);
  assert.deepEqual(all.counts, { all: 7, due: 2, pending: 4, completed: 1 });
  assert.deepEqual(ids(guaranteeScreen(ROWS, parseGuaranteeFilters({ status: "due" })).rows), ["a", "b"]);
  assert.deepEqual(ids(guaranteeScreen(ROWS, parseGuaranteeFilters({ status: "pending" })).rows), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(guaranteeScreen(ROWS, parseGuaranteeFilters({ status: "completed" })).rows), ["e"]);
  for (const s of ["due", "pending", "completed"] as const) {
    assert.equal(guaranteeScreen(ROWS, parseGuaranteeFilters({ status: s })).rows.length, all.counts[s]);
  }
});

test("search by name or email narrows the rows and every count", () => {
  const s = guaranteeScreen(ROWS, parseGuaranteeFilters({ q: "c@x.in" }));
  assert.deepEqual(ids(s.rows), ["c"]);
  assert.deepEqual(s.counts, { all: 1, due: 0, pending: 1, completed: 0 });
});

test("strip: covered excludes the not eligible; due, coming up and refunded are ₹ and add up", () => {
  const s = guaranteeStrip(ROWS);
  assert.deepEqual({ covered: s.covered, of: s.students }, { covered: 6, of: 7 });
  assert.deepEqual({ n: s.due.count, minor: s.due.minor }, { n: 2, minor: 1_249_900 + 1_000_000 });
  assert.deepEqual({ n: s.upcoming.count, minor: s.upcoming.minor }, { n: 2, minor: 1_249_900 + 500_000 });
  assert.deepEqual({ n: s.refunded.count, minor: s.refunded.minor }, { n: 1, minor: 1_249_900 });
  // Money still owed = due + coming up = the Pending view's sum.
  const pending = guaranteeScreen(ROWS, parseGuaranteeFilters({ status: "pending" })).rows.reduce((n, r) => n + r.refundableMinor, 0);
  assert.equal(s.due.minor + s.upcoming.minor, pending);
  assert.deepEqual(guaranteeStrip([]), { students: 0, covered: 0, due: { count: 0, minor: 0 }, upcoming: { count: 0, minor: 0 }, refunded: { count: 0, minor: 0 } });
});

test("the strip follows the search, not the view", () => {
  const f = parseGuaranteeFilters({ q: "S a", status: "completed" });
  const screen = guaranteeScreen(ROWS, f);
  assert.deepEqual(ids(screen.rows), []);
  assert.deepEqual({ due: screen.strip.due.count, students: screen.strip.students }, { due: 1, students: 1 });
});

test("finding names the refunds due now and what they come to; none due says so", () => {
  assert.equal(guaranteeFinding(ROWS), "2 refunds due now · ₹22,499");
  assert.equal(guaranteeFinding([ROWS[2], ROWS[3]]), "No refunds due now · 2 coming up, ₹17,499");
  assert.equal(guaranteeFinding([ROWS[0]]), "1 refund due now · ₹12,499");
  assert.equal(guaranteeFinding([]), "No students covered yet");
});

test("CSV is the on-screen columns for the rows of the view and search", () => {
  const list = guaranteeScreen(ROWS, parseGuaranteeFilters({ status: "due" })).rows;
  const lines = toCsv(list, GUARANTEE_CSV_COLUMNS).replace("﻿", "").trim().split("\r\n");
  assert.equal(lines[0], "Student,Email,Paid,Refundable,Eligible on,Where it stands,Status");
  assert.equal(lines.length, 3);
  assert.equal(lines[1], 'S a,a@x.in,"₹12,499","₹12,499",21 Jul 2026,"₹12,499 refund was due 21 Jul 2026",Overdue');
  assert.equal(lines[2], 'S b,b@x.in,"₹10,000","₹10,000",8 Dec 2026,"₹10,000 refund due by 8 Dec 2026",Due');
  // A student the guarantee does not apply to has no refundable amount or date: blank, not ₹0.
  assert.equal(toCsv([ROWS[5]], GUARANTEE_CSV_COLUMNS).trim().split("\r\n")[1], 'S f,f@x.in,"₹12,499",,,Not eligible: Placed with an employer,Not eligible');
});
