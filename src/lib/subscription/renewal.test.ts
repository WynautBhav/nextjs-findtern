import assert from "node:assert/strict";
import { test } from "node:test";

import { renewalKey, renewalOf, reminderStage, RENEWAL_WINDOW_DAYS } from "./renewal.ts";

const DAY = 86_400_000;
const NOW = new Date("2026-12-01T10:00:00.000Z");
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

test("window is 30 days", () => assert.equal(RENEWAL_WINDOW_DAYS, 30));

test("expiring: active with 30 days or fewer left, with the days left", () => {
  assert.deepEqual(renewalOf({ status: "expiring", endsAt: at(30) }, NOW), { kind: "expiring", daysLeft: 30, daysSinceEnd: null, endsAt: at(30) });
  assert.equal(renewalOf({ status: "expiring", endsAt: at(0.5) }, NOW)?.daysLeft, 1);
  assert.equal(renewalOf({ status: "expiring", endsAt: at(7) }, NOW)?.daysLeft, 7);
});

test("an active subscription with more than 30 days left is not due", () => {
  assert.equal(renewalOf({ status: "active", endsAt: at(31) }, NOW), null);
  assert.equal(renewalOf({ status: "active", endsAt: at(200) }, NOW), null);
});

test("lapsed: ended within the last 30 days and not renewed", () => {
  assert.deepEqual(renewalOf({ status: "expired", endsAt: at(-1) }, NOW), { kind: "lapsed", daysLeft: null, daysSinceEnd: 1, endsAt: at(-1) });
  assert.equal(renewalOf({ status: "expired", endsAt: at(-0.1) }, NOW)?.daysSinceEnd, 0);
  assert.equal(renewalOf({ status: "expired", endsAt: at(-30) }, NOW)?.kind, "lapsed");
});

test("ended more than 30 days ago, revoked or never held: nothing to chase", () => {
  assert.equal(renewalOf({ status: "expired", endsAt: at(-31) }, NOW), null);
  assert.equal(renewalOf({ status: "revoked", endsAt: null }, NOW), null);
  assert.equal(renewalOf({ status: "none", endsAt: null }, NOW), null);
  assert.equal(renewalOf({ status: "expired", endsAt: null }, NOW), null);
});

test("a renewed subscription (active again, far end) leaves the list", () => {
  assert.equal(renewalOf({ status: "active", endsAt: at(365) }, NOW), null);
});

test("reminder stage: 30 days, then 7 days; the tightest window inside wins; never for lapsed", () => {
  const info = (d: number) => renewalOf({ status: "expiring", endsAt: at(d) }, NOW);
  assert.equal(reminderStage(info(30)), 30);
  assert.equal(reminderStage(info(8)), 30);
  assert.equal(reminderStage(info(7)), 7);
  assert.equal(reminderStage(info(1)), 7);
  assert.equal(reminderStage(renewalOf({ status: "expired", endsAt: at(-2) }, NOW)), null);
  assert.equal(reminderStage(null), null);
});

test("reminder key: one per employer, end date and stage; a renewal (new end date) starts fresh", () => {
  assert.equal(renewalKey("e1", at(20), 30), renewalKey("e1", at(20), 30));
  assert.notEqual(renewalKey("e1", at(20), 30), renewalKey("e1", at(20), 7));
  assert.notEqual(renewalKey("e1", at(20), 30), renewalKey("e1", at(385), 30));
  assert.notEqual(renewalKey("e1", at(20), 30), renewalKey("e2", at(20), 30));
});

import { compareRenewals, renewalRecord, renewalRows } from "./renewal.ts";
import { QUEUE_ORDER, groupByQueue } from "../admin/dashboard-queues-pure.ts";
import type { SubscriptionRow } from "./admin-list.ts";

const row = (employerId: string, over: Partial<SubscriptionRow>): SubscriptionRow => ({
  employerId, company: `Co ${employerId}`, email: `${employerId}@x.test`, status: "active", active: true, startedAt: null, endsAt: null, daysLeft: null,
  source: "paid", amountMinor: 1_180_000, feeExGstMinor: 1_000_000, gstMinor: 180_000, currency: "INR", paymentRowId: null, orderRef: null, note: "", revokedAt: null, ...over,
});
const rowsFx = [
  row("far", { status: "active", endsAt: at(200), daysLeft: 200 }),
  row("soon", { status: "expiring", endsAt: at(5), daysLeft: 5 }),
  row("later", { status: "expiring", endsAt: at(25), daysLeft: 25 }),
  row("gone", { status: "expired", endsAt: at(-3), active: false }),
  row("old", { status: "expired", endsAt: at(-90), active: false }),
  row("rev", { status: "revoked", endsAt: null, active: false }),
];

test("renewal rows: only those due, most urgent (earliest end date) first, so a lapsed one leads", () => {
  const list = renewalRows(rowsFx, NOW);
  assert.deepEqual(list.map((r) => r.row.employerId), ["gone", "soon", "later"]);
  assert.equal(list[0].info.kind, "lapsed");
  assert.equal(compareRenewals({ endsAt: at(1), id: "a" }, { endsAt: at(1), id: "b" }) < 0, true);
});

test("queue record: employer link, the end date, the fee in its own currency; no INR figure for a USD fee", () => {
  const [gone, soon] = renewalRows(rowsFx, NOW);
  const r = renewalRecord(gone.row, gone.info);
  assert.equal(r.queue, "renewals");
  assert.equal(r.id, "renewals:gone");
  assert.equal(r.href, "/admin/companies/gone");
  assert.equal(r.title, "Co gone");
  assert.equal(r.when, at(-3));
  assert.equal(r.ageDays, 3);
  assert.equal(r.amountMinorInr, null);
  assert.match(r.subtitle, /ended/i);
  assert.ok(r.props.length >= 3 && r.props.length <= 6);
  assert.ok(r.props.some((p) => p.label === "Fee paid (ex-GST)" && p.value.includes("10,000")));
  const s = renewalRecord(soon.row, soon.info);
  assert.match(s.subtitle, /ends/i);
  assert.equal(s.ageDays, null);
  const usd = renewalRecord(row("u", { status: "expiring", endsAt: at(9), currency: "USD", feeExGstMinor: 10_000 }), { kind: "expiring", daysLeft: 9, daysSinceEnd: null, endsAt: at(9) });
  assert.ok(usd.props.some((p) => p.value.includes("$") && p.value.includes("100")));
});

test("the dashboard knows the queue: it is in the order and groups its records", () => {
  assert.ok(QUEUE_ORDER.includes("renewals"));
  const [gone] = renewalRows(rowsFx, NOW);
  assert.equal(groupByQueue([renewalRecord(gone.row, gone.info)]).renewals.length, 1);
});

import { plannedReminders } from "./renewal.ts";

test("planned reminders: one per expiring employer at its stage; lapsed, far and revoked get none", () => {
  const plan = plannedReminders([...rowsFx, row("w", { status: "expiring", endsAt: at(7), daysLeft: 7 }), row("v", { status: "expiring", endsAt: at(30), daysLeft: 30 })], NOW);
  assert.deepEqual(
    plan.map((p) => [p.employerId, p.stage, p.daysLeft]).sort(),
    [["later", 30, 25], ["soon", 7, 5], ["v", 30, 30], ["w", 7, 7]],
  );
  for (const p of plan) assert.equal(p.key, renewalKey(p.employerId, p.endsAt, p.stage));
  assert.equal(new Set(plan.map((p) => p.key)).size, plan.length);
});
