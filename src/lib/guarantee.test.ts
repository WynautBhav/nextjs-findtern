import assert from "node:assert/strict";
import { test } from "node:test";

import { GUARANTEE_MONTHS, HIDDEN_GUARANTEE_DAYS, guaranteeEnded, hiddenDays, hiddenTooLong, guaranteeMisses, guaranteeReason, guaranteeState } from "./guarantee.ts";

const now = new Date("2026-11-04T06:00:00Z");
const declined = { status: "rejected", offerDetails: { declinedBy: "intern" } };
const lapsed = { status: "sent", offerDetails: { startDate: "2026-11-01" } };
const open = { status: "sent", offerDetails: { startDate: "2026-12-01" } };

// Owner, 3 Dec 2026: the 3rd miss ends the guarantee (was the 4th).
test("2 declines keep the guarantee", () => {
  const m = guaranteeMisses([declined, declined, open], now);
  assert.deepEqual(m, { declined: 2, lapsed: 0, total: 2 });
  assert.equal(guaranteeEnded({}, m), false);
});

test("2 declines + 1 lapse end it, and so do 3 declines", () => {
  assert.equal(guaranteeEnded({}, guaranteeMisses([declined, declined, declined], now)), true);
  const m = guaranteeMisses([declined, declined, lapsed], now);
  assert.equal(m.lapsed, 1);
  assert.equal(guaranteeEnded({}, m), true);
});

test("withdrawn, sibling/admin expired, admin-rejected are ignored", () => {
  const m = guaranteeMisses(
    [
      { status: "withdrawn", offerDetails: {} },
      { status: "expired", offerDetails: { startDate: "2026-11-01" } },
      { status: "rejected", offerDetails: { closedByAdminAt: "x" } },
      { status: "accepted", offerDetails: { startDate: "2026-11-01" } },
    ],
    now,
  );
  assert.equal(m.total, 0);
});

test("the acknowledged stamp is honoured", () => {
  assert.equal(guaranteeEnded({ guaranteeEndedAt: "2026-11-01T00:00:00Z" }, { total: 0 }), true);
  assert.equal(guaranteeEnded(null, { total: 0 }), false);
});

test("a lapse stamped before the row was expired or withdrawn still counts", () => {
  const stamped = { offerDetails: { startDate: "2026-11-01", lapsedAt: "2026-11-02T00:00:00Z" } };
  const m = guaranteeMisses([declined, declined, declined, { status: "expired", ...stamped }, { status: "withdrawn", ...stamped }], now);
  assert.equal(m.lapsed, 2);
  assert.equal(guaranteeEnded({}, m), true);
});

test("an interview_scheduled offer past its start is not a lapse", () => {
  const m = guaranteeMisses([{ status: "interview_scheduled", offerDetails: { startDate: "2026-11-01" } }], now);
  assert.equal(m.total, 0);
});

test("an offer closed or expired by admin never counts, even when its start day had passed", () => {
  const closed = (status: string, extra: Record<string, unknown> = {}) => ({
    status,
    offerDetails: { startDate: "2026-11-01", closedByAdminAt: "2026-11-03T00:00:00Z", closedByAdminStatus: status, ...extra },
  });
  const m = guaranteeMisses(
    [
      closed("rejected", { lapsedAt: "2026-11-02T00:00:00Z" }),
      closed("expired", { lapsedAt: "2026-11-02T00:00:00Z" }),
      closed("expired"),
      // Still `sent` and past start, with the admin stamp: not a lapse either.
      { status: "sent", offerDetails: { startDate: "2026-11-01", closedByAdminAt: "2026-11-03T00:00:00Z" } },
    ],
    now,
  );
  assert.deepEqual(m, { declined: 0, lapsed: 0, total: 0 });
  // Two declines plus admin-closed lapses stay under the limit.
  const two = guaranteeMisses([declined, declined, closed("rejected", { lapsedAt: "2026-11-02T00:00:00Z" })], now);
  assert.equal(two.total, 2);
  assert.equal(guaranteeEnded({}, two), false);
});

const fullTime = (status: string, extra: Record<string, unknown> = {}) => ({
  status,
  offerDetails: { fullTimeOffer: { jobTitle: "Analyst", annualCtc: 600000 }, startDate: "2026-11-01", ...extra },
});

test("a declined or lapsed full-time conversion offer does not count; internship offers still do", () => {
  const m = guaranteeMisses(
    [
      fullTime("rejected", { declinedBy: "intern" }),
      fullTime("sent"),
      fullTime("expired", { lapsedAt: "2026-11-02T00:00:00Z" }),
    ],
    now,
  );
  assert.deepEqual(m, { declined: 0, lapsed: 0, total: 0 });
  const mixed = guaranteeMisses([declined, declined, fullTime("rejected", { declinedBy: "intern" }), fullTime("sent")], now);
  assert.equal(mixed.total, 2);
  assert.equal(guaranteeEnded({}, mixed), false);
  // The third internship miss still ends it.
  assert.equal(guaranteeEnded({}, guaranteeMisses([declined, declined, lapsed, fullTime("sent")], now)), true);
});

test("the guarantee window is 6 months", () => {
  assert.equal(GUARANTEE_MONTHS, 6);
});

// Owner, 27 Nov 2026: a student who entered their college's code has no Findtern placement guarantee, so they can turn
// down as many offers as they want. Trigger data: four declines, which end the guarantee of anyone else.
test("a student who joined with a college code has no guarantee: no miss limit, never 'ended'", () => {
  const declined = { status: "rejected", offerDetails: { declinedBy: "intern" } };
  const misses = guaranteeMisses([declined, declined, declined, declined]);
  const member = (verifiedBy: string, extra: Record<string, unknown> = {}) => ({ status: "verified", verifiedBy, leftAt: null, ...extra });
  for (const by of ["college_code", "promo", "drive_code", "roster", "tpo"]) assert.equal(guaranteeState({}, misses, member(by)), "none", by);
  // Same misses, no code: the guarantee ends as before.
  assert.equal(guaranteeState({}, misses, null), "ended");
  assert.equal(guaranteeState({}, guaranteeMisses([declined]), null), "active");
  // A college email alone is not a code; a student who left the college is back on the guarantee.
  assert.equal(guaranteeState({}, guaranteeMisses([declined]), member("email_domain")), "active");
  assert.equal(guaranteeState({}, guaranteeMisses([declined]), member("college_code", { leftAt: new Date() })), "active");
  assert.equal(guaranteeState({}, guaranteeMisses([declined]), member("college_code", { status: "claimed" })), "active");
});

test("the reason a student has no guarantee is said in plain words, and none while it is active", () => {
  assert.equal(guaranteeReason("active", { declined: 2, lapsed: 0, total: 2 }), null);
  assert.equal(guaranteeReason("none", { declined: 0, lapsed: 0, total: 0 }), "Joined with a college code");
  assert.equal(guaranteeReason("ended", { declined: 2, lapsed: 3, total: 5 }), "5 offers missed (2 turned down, 3 let lapse)");
  assert.equal(guaranteeReason("ended", { declined: 4, lapsed: 0, total: 4 }), "4 offers missed (4 turned down)");
  assert.equal(guaranteeReason("ended", { declined: 1, lapsed: 0, total: 1 }), "Turned down or let lapse more than 2 offers");
});

// Owner rule (30 Nov 2026; cumulative and "more than 30" since 3 Dec 2026): own switch off more than 30 days loses the guarantee.
test("open to work off for more than 30 days ends the guarantee; staff hiding, a shorter break or no stamp do not", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const none = guaranteeMisses([]);
  const off = (days: number, extra: Record<string, unknown> = {}) => ({ openToWork: false, hiddenAt: new Date(now.getTime() - days * 86_400_000).toISOString(), ...extra });
  assert.equal(HIDDEN_GUARANTEE_DAYS, 30);
  assert.equal(guaranteeState(off(30.1), none, null, now), "ended");
  assert.equal(guaranteeState(off(30), none, null, now), "active");
  assert.equal(guaranteeState(off(45, { hiddenByAdmin: true }), none, null, now), "active");
  assert.equal(guaranteeState({ openToWork: false }, none, null, now), "active");
  assert.equal(guaranteeState({ ...off(45), openToWork: true }, none, null, now), "active");
  // College-code students have no guarantee to lose.
  assert.equal(guaranteeState(off(45), none, { status: "verified", verifiedBy: "college_code", leftAt: null }, now), "none");
  // The reason says what ended it, now and after the student switched back on (the stored end).
  assert.equal(guaranteeReason("ended", none, off(45), now), "Open to work off for more than 30 days in total");
  assert.equal(guaranteeReason("ended", none, { openToWork: true, guaranteeEndedAt: "2026-11-01T00:00:00Z", guaranteeEndReason: "open_to_work_off" }, now), "Open to work off for more than 30 days in total");
  // Missed offers still read as before when they are the cause.
  assert.equal(guaranteeReason("ended", { declined: 4, lapsed: 0, total: 4 }, off(45), now), "4 offers missed (4 turned down)");
});

// Owner, 3 Dec 2026: hidden days add up over every stretch, recorded from that day on.
test("hidden days are cumulative: past stretches plus the current one; staff hiding never counts", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const day = 86_400_000;
  const past = { openToWork: true, hiddenMsBefore: 20 * day };
  assert.equal(hiddenDays(past, now), 20);
  assert.equal(hiddenTooLong(past, now), false);
  const offAgain = { openToWork: false, hiddenMsBefore: 20 * day, hiddenAt: new Date(now.getTime() - 11 * day).toISOString() };
  assert.equal(hiddenDays(offAgain, now), 31);
  assert.equal(hiddenTooLong(offAgain, now), true);
  assert.equal(guaranteeState(offAgain, guaranteeMisses([]), null, now), "ended");
  // A staff hide adds nothing on top of what was recorded.
  assert.equal(hiddenDays({ ...offAgain, hiddenByAdmin: true }, now), 20);
  assert.equal(hiddenDays({}, now), 0);
  assert.equal(hiddenDays({ hiddenMsBefore: -5 }, now), 0);
});
