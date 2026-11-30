import assert from "node:assert/strict";
import test from "node:test";

import { expiryDedupeKey, expiryNotices, planExpiry } from "./proposal-expiry-plan.ts";

const NOW = new Date("2026-11-25T10:00:00Z"); // Wed 25 Nov, 15:30 IST

const row = (id: string, startDate: string, extra: Record<string, unknown> = {}) => ({ id, status: "accepted", hiredAt: null, offerDetails: { startDate }, ...extra });

test("planExpiry keeps only accepted, unpaid, start-day-begun offers with no open order", () => {
  const rows = [
    row("past", "2026-11-20"),
    row("today", "2026-11-25"),
    row("future", "2026-11-26"),
    row("open", "2026-11-20"),
    row("hired", "2026-11-20", { status: "hired", hiredAt: new Date("2026-11-19T00:00:00Z") }),
    row("processing", "2026-11-20", { status: "processing" }),
    row("sent", "2026-11-20", { status: "sent" }),
    row("nodate", ""),
  ];
  assert.deepEqual(planExpiry(rows, new Set(["open"]), NOW).map((r) => r.id), ["past", "today"]);
});

test("planExpiry: 00:00 IST on the start day is the boundary", () => {
  const rows = [row("a", "2026-11-26")];
  assert.equal(planExpiry(rows, new Set(), new Date("2026-11-25T18:29:59Z")).length, 0);
  assert.equal(planExpiry(rows, new Set(), new Date("2026-11-25T18:30:00Z")).length, 1);
});

test("planExpiry is idempotent: an already expired row is not planned again", () => {
  assert.equal(planExpiry([row("x", "2026-11-20", { status: "expired" })], new Set(), NOW).length, 0);
});

test("dedupe keys are per proposal and per side", () => {
  assert.equal(expiryDedupeKey("p1", "employer"), "proposal_expired_unpaid:p1:employer");
  assert.notEqual(expiryDedupeKey("p1", "intern"), expiryDedupeKey("p1", "employer"));
});

const base = { proposalId: "p1", role: "Design Intern", initials: "AK", company: "Northwind", startDate: "2026-11-20", site: "https://app.findtern.test", projectTakenDown: false };

test("employer notice: initials only, no name or pay figure, says what to do, links to proposals", () => {
  const n = expiryNotices(base);
  assert.ok(n.employer);
  assert.equal(n.employer.title, "Offer expired before payment");
  assert.match(n.employer.message, /AK/);
  assert.match(n.employer.message, /Design Intern/);
  assert.match(n.employer.message, /20 Nov 2026/);
  assert.match(n.employer.message, /new proposal/i);
  assert.doesNotMatch(JSON.stringify(n), /₹|\$|stipend|salary/i);
  assert.equal(n.employer.email?.cta?.url, "https://app.findtern.test/employer/proposals");
  assert.equal(n.employer.data.proposalId, "p1");
});

test("employer notice has no email when the site origin is unknown (never a broken link)", () => {
  assert.equal(expiryNotices({ ...base, site: null }).employer?.email, undefined);
});

test("a taken-down project: the employer is not notified, the intern still is", () => {
  const n = expiryNotices({ ...base, projectTakenDown: true });
  assert.equal(n.employer, null);
  assert.ok(n.intern.message.length > 0);
});

test("intern notice: names the company and role, asks nothing of them", () => {
  const n = expiryNotices(base);
  assert.match(n.intern.message, /Northwind/);
  assert.match(n.intern.message, /Design Intern/);
  assert.match(n.intern.message, /nothing/i);
  assert.equal(n.intern.data.proposalId, "p1");
});

// B13: an accepted, unpaid FULL-TIME offer (start date nested or missing) expires 14 days after acceptance.
const DAY_MS = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();
const ft = (id: string, acceptedDaysAgo: number | null, extra: Record<string, unknown> = {}) => ({
  id,
  status: "accepted",
  hiredAt: null,
  updatedAt: new Date(NOW.getTime() - 1 * DAY_MS),
  offerDetails: { fullTimeOffer: { ctc: 600000 }, ...(acceptedDaysAgo === null ? {} : { acceptedAt: ago(acceptedDaysAgo) }) },
  ...extra,
});

test("planExpiry: a full-time offer accepted 13 days ago stays, 15 days ago expires, paid and open-order ones never do", () => {
  const rows = [
    ft("ft13", 13),
    ft("ft15", 15),
    ft("ft40", 40),
    ft("ftPaid", 40, { status: "hired", hiredAt: new Date("2026-10-01T00:00:00Z") }),
    ft("ftProcessing", 40, { status: "processing" }),
    ft("ftOpenOrder", 40),
    ft("ftSent", 40, { status: "sent" }),
    row("internPast", "2026-11-20"),
    row("internFuture", "2026-12-20"),
    // an internship accepted long ago with a future start is NOT touched by the 14-day rule
    { ...row("internOldAccept", "2026-12-20"), offerDetails: { startDate: "2026-12-20", acceptedAt: ago(60) } },
  ];
  assert.deepEqual(planExpiry(rows, new Set(["ftOpenOrder"]), NOW).map((r) => r.id), ["ft15", "ft40", "internPast"]);
});

test("planExpiry: a legacy full-time offer with no acceptedAt counts from its last update", () => {
  const old = ft("legacyOld", null, { updatedAt: new Date(NOW.getTime() - 20 * DAY_MS) });
  const fresh = ft("legacyFresh", null, { updatedAt: new Date(NOW.getTime() - 2 * DAY_MS) });
  assert.deepEqual(planExpiry([old, fresh], new Set(), NOW).map((r) => r.id), ["legacyOld"]);
});

test("planExpiry: the 14 day boundary is exact", () => {
  const rows = [ft("edge", 14)];
  assert.equal(planExpiry(rows, new Set(), new Date(NOW.getTime() - 1)).length, 0);
  assert.equal(planExpiry(rows, new Set(), NOW).length, 1);
});

test("a full-time expiry notice says 14 days and quotes no start date", () => {
  const n = expiryNotices({ ...base, startDate: "", afterDays: 14 });
  assert.match(n.employer!.message, /within 14 days of being accepted/);
  assert.match(n.intern.message, /within 14 days of being accepted/);
  assert.doesNotMatch(`${n.employer!.message} ${n.intern.message}`, /start date/);
  assert.equal(n.employer!.data.reason, "unpaid_past_start");
});

test("the full-time pay window SQL is the pure rule: full-time only, 14 days back, UTC", async () => {
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const { sql } = await import("drizzle-orm");
  const { fullTimeUnpaidCutoff, fullTimeUnpaidDueSql } = await import("./offer-start-sql.ts");
  assert.equal(fullTimeUnpaidCutoff(NOW), "2026-11-11T10:00:00.000Z");
  const q = new PgDialect().sqlToQuery(fullTimeUnpaidDueSql(sql.raw("p.offer_details"), sql.raw("p.updated_at"), fullTimeUnpaidCutoff(NOW)));
  assert.match(q.sql, /jsonb_typeof\(p\.offer_details->'fullTimeOffer'\) = 'object'/);
  assert.match(q.sql, /acceptedAt/);
  assert.match(q.sql, /p\.updated_at\) <= \$\d::timestamp/);
  assert.deepEqual(q.params.slice(-1), ["2026-11-11T10:00:00.000Z"]);
});
