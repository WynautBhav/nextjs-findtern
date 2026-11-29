import assert from "node:assert/strict";
import { test } from "node:test";

import { FOLLOW_UP_TARGETS, callChangeError, callDateError, callDateStamp, callsOf, historyText, istDay } from "./follow-ups.ts";

const NOW = new Date("2026-11-29T10:00:00Z"); // 3:30 PM India time, 29 Nov

test("colleges are not a follow-up target (the route's zod enum rejects them with 400)", () => {
  assert.deepEqual([...FOLLOW_UP_TARGETS], ["student", "employer"]);
});

test("a call's date is the day the admin set; ordering stays by save time", () => {
  const rows = [
    { status: "call_1", note: "first", createdAt: "2026-11-28T09:00:00Z", calledAt: "2026-11-20T06:30:00Z", by: "Priya" },
    // A later save of the same ticked call edits it: newest saved row wins, even with an older call date.
    { status: "call_1", note: "fixed note", createdAt: "2026-11-29T09:00:00Z", calledAt: "2026-11-18T06:30:00Z", by: "Ravi" },
    { status: "call_2", note: null, createdAt: "2026-11-29T08:00:00Z", calledAt: null, by: null },
  ];
  const c = callsOf(rows);
  assert.deepEqual(c.call1, { at: "2026-11-18T06:30:00.000Z", by: "Ravi", note: "fixed note" });
  // No call date stored: the save time is the call date.
  assert.equal(c.call2?.at, "2026-11-29T08:00:00.000Z");
});

test("re-saving a ticked call is allowed; the order rules stay", () => {
  assert.equal(callChangeError({ call1: true, call2: false }, { call: 1, done: true }), null);
  assert.equal(callChangeError({ call1: true, call2: true }, { call: 2, done: true }), null);
  assert.equal(callChangeError({ call1: false, call2: false }, { call: 2, done: true }), "Mark Call 1 first.");
  assert.equal(callChangeError({ call1: true, call2: true }, { call: 1, done: false }), "Undo Call 2 first.");
});

test("call date: YYYY-MM-DD, a real day, not in the future (India time), not before 2024", () => {
  assert.equal(callDateError("2026-11-29", NOW), null);
  assert.equal(callDateError("2024-01-01", NOW), null);
  assert.match(callDateError("2026-11-30", NOW) ?? "", /future/);
  assert.match(callDateError("2023-12-31", NOW) ?? "", /2024/);
  assert.ok(callDateError("2026-02-30", NOW));
  assert.ok(callDateError("29/11/2026", NOW));
  // 29 Nov 11:00 PM India time is still 29 Nov there, though UTC says the 29th too; 30 Nov 1 AM India is the 30th.
  assert.equal(callDateError("2026-11-30", new Date("2026-11-29T19:30:00Z")), null);
  assert.equal(istDay(new Date("2026-11-29T19:30:00Z")), "2026-11-30");
});

test("call date stamp: today keeps the save time; an earlier day is noon India time", () => {
  assert.equal(callDateStamp("2026-11-29", NOW).toISOString(), NOW.toISOString());
  assert.equal(callDateStamp("2026-11-20", NOW).toISOString(), "2026-11-20T06:30:00.000Z");
});

test("history line shows the call day when it differs from the save day", () => {
  assert.equal(historyText({ status: "call_1", at: "2026-11-28T10:40:00.000Z", by: "Priya", calledAt: "2026-11-20T06:30:00.000Z" }), "Call 1 marked by Priya 28 Nov, 4:10 PM (call on 20 Nov)");
  assert.equal(historyText({ status: "call_1", at: "2026-11-28T10:40:00.000Z", by: "Priya", calledAt: "2026-11-28T10:40:00.000Z" }), "Call 1 marked by Priya 28 Nov, 4:10 PM");
  assert.equal(historyText({ status: "call_1", at: "2026-11-28T10:40:00.000Z", by: null, calledAt: null }), "Call 1 marked 28 Nov, 4:10 PM");
});

test("call dates: Call 2 is never dated before Call 1 (same India day is fine), Call 1 never after Call 2", async () => {
  const { callOrderError } = await import("./follow-ups.ts");
  const mark = (at: string) => ({ at, by: null, note: null });
  const c1 = { call1: mark("2026-11-20T10:00:00.000Z"), call2: null };
  assert.equal(callOrderError(c1, 2, new Date("2026-11-19T10:00:00.000Z")), "Call 2 can't be dated before Call 1.");
  assert.equal(callOrderError(c1, 2, new Date("2026-11-20T02:00:00.000Z")), null);
  assert.equal(callOrderError({ call1: mark("2026-11-20T10:00:00.000Z"), call2: mark("2026-11-22T10:00:00.000Z") }, 1, new Date("2026-11-23T10:00:00.000Z")), "Call 1 can't be dated after Call 2.");
  assert.equal(callOrderError({ call1: null, call2: null }, 1, new Date()), null);
});
