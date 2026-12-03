import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import {
  buildPromoRows,
  PROMO_CSV_COLUMNS,
  PROMO_STATUS_LABEL,
  parsePromoFilters,
  promoStrip,
  promoView,
  seatShare,
  type PromoSource,
  type PromoUsage,
} from "./intern-promo.ts";

const NOW = new Date("2026-12-02T06:00:00Z");
const src = (o: Partial<PromoSource> & { id: string; code: string }): PromoSource => ({
  description: null, discountType: "fixed", discountValue: 62_500, maxUsages: 100, usedCount: 32, validFrom: null, validUntil: null,
  isActive: true, appliesTo: "intern", collegeId: null, createdAt: new Date("2026-10-11T06:00:00Z"), ...o,
});

// Five codes, one of each reason plus a college code and an unlimited one.
const PROMOS: PromoSource[] = [
  src({ id: "a", code: "NEW25", discountType: "percentage", discountValue: 25, maxUsages: 100, usedCount: 32, validUntil: new Date("2026-12-31T18:29:00Z") }), // active
  src({ id: "b", code: "OLD625", maxUsages: 100, usedCount: 32, validFrom: new Date("2026-10-11T00:00:00Z"), validUntil: new Date("2026-11-11T00:00:00Z") }), // expired
  src({ id: "c", code: "FULL10", discountType: "percentage", discountValue: 10, maxUsages: 20, usedCount: 20 }), // full
  src({ id: "d", code: "PAUSED", maxUsages: null, usedCount: 7, isActive: false, appliesTo: "both" }), // inactive, no limit
  src({ id: "e", code: "JKLU", discountType: "percentage", discountValue: 100, maxUsages: 300, usedCount: 120, collegeId: "col_1" }), // active, college
];
const USAGES: PromoUsage[] = [
  { promoCodeId: "a", userId: "u1", discountMinor: 62_500 },
  { promoCodeId: "a", userId: "u2", discountMinor: 62_500 },
  { promoCodeId: "b", userId: "u2", discountMinor: 62_500 }, // u2 used two codes over time
  { promoCodeId: "e", userId: "u3", discountMinor: 250_000 },
  { promoCodeId: "zzz", userId: "u9", discountMinor: 999_900 }, // a code that is not an intern code: ignored
];
const rows = buildPromoRows(PROMOS, USAGES, NOW);
const by = (id: string) => rows.find((r) => r.id === id)!;

test("status says why: active, inactive, expired, full; type from collegeId", () => {
  assert.deepEqual(rows.map((r) => r.status), ["active", "expired", "full", "inactive", "active"]);
  assert.deepEqual(rows.map((r) => r.type), ["individual", "individual", "individual", "individual", "college"]);
  assert.equal(PROMO_STATUS_LABEL.expired, "Expired");
});

test("date issued is validFrom, else createdAt; seats keep null as no limit", () => {
  assert.equal(by("b").issuedAt, "2026-10-11T00:00:00.000Z");
  assert.equal(by("a").issuedAt, "2026-10-11T06:00:00.000Z");
  assert.equal(by("d").seatsIssued, null);
  assert.equal(by("d").seatsFilled, 7);
});

test("seatShare is the true ratio, none without a cap, never above 1", () => {
  assert.equal(seatShare(by("a")), 0.32);
  assert.equal(seatShare(by("d")), null);
  assert.equal(seatShare({ seatsIssued: 0, seatsFilled: 0 }), null);
  assert.equal(seatShare({ seatsIssued: 10, seatsFilled: 14 }), 1);
});

test("usage per code: discount given and distinct students", () => {
  assert.equal(by("a").discountGivenMinor, 125_000);
  assert.equal(by("a").students, 2);
  assert.equal(by("c").discountGivenMinor, 0);
  assert.equal(by("e").students, 1);
});

test("Active view is the active codes, Past the rest; the tab counts add up to every code that matches", () => {
  const active = promoView(rows, parsePromoFilters({}));
  assert.deepEqual(active.rows.map((r) => r.id), ["a", "e"]);
  assert.deepEqual(active.counts, { active: 2, past: 3 });
  const past = promoView(rows, parsePromoFilters({ view: "past" }));
  assert.deepEqual(past.rows.map((r) => r.id), ["b", "c", "d"]);
  assert.equal(active.counts.active + active.counts.past, rows.length);
});

test("search matches name, discount, status and seats issued", () => {
  const ids = (q: string) => promoView(rows, parsePromoFilters({ view: "past", q })).rows.map((r) => r.id);
  assert.deepEqual(ids("old"), ["b"]);
  assert.deepEqual(ids("625"), ["b", "d"]); // OLD625 by name, PAUSED by its ₹625 discount
  assert.deepEqual(ids("10%"), ["c"]);
  assert.deepEqual(ids("expired"), ["b"]);
  assert.deepEqual(ids("100"), ["b"]); // seats issued
  assert.deepEqual(ids("zzz"), []);
});

test("counts follow the filters: a type filter changes both tab counts to what each list shows", () => {
  const f = parsePromoFilters({ type: "college" });
  const v = promoView(rows, f);
  assert.deepEqual(v.counts, { active: 1, past: 0 });
  assert.deepEqual(v.rows.map((r) => r.id), ["e"]);
});

test("discount filter splits percentage and fixed", () => {
  assert.deepEqual(promoView(rows, parsePromoFilters({ discount: "fixed", view: "past" })).rows.map((r) => r.id), ["b", "d"]);
  assert.deepEqual(promoView(rows, parsePromoFilters({ discount: "percentage" })).rows.map((r) => r.id), ["a", "e"]);
});

test("status filter picks one reason", () => {
  assert.deepEqual(promoView(rows, parsePromoFilters({ status: "full", view: "past" })).rows.map((r) => r.id), ["c"]);
  assert.deepEqual(promoView(rows, parsePromoFilters({ status: "bogus" })).rows.map((r) => r.id), ["a", "e"]);
});

test("date range keeps codes whose issue-to-expiry window overlaps it; no expiry runs on", () => {
  const ids = (p: Record<string, string>) => promoView(rows, parsePromoFilters({ view: "past", ...p })).rows.map((r) => r.id);
  assert.deepEqual(ids({ from: "2026-11-20", to: "2026-11-30" }), ["c", "d"]); // b expired on 11 Nov
  assert.deepEqual(ids({ from: "2026-10-12", to: "2026-10-20" }), ["b", "c", "d"]);
  assert.deepEqual(ids({ to: "2026-10-10" }), []); // nothing issued by then
  assert.deepEqual(ids({ from: "2027-06-01" }), ["c", "d"]); // only the two with no expiry
});

test("strip comes from the filtered rows of both views and its parts sum", () => {
  const all = promoView(rows, parsePromoFilters({})).filtered;
  const s = promoStrip(all);
  assert.equal(s.active, 2);
  assert.equal(s.codes, 5);
  // Seats over capped codes only: 100 + 100 + 20 + 300 issued, 32 + 32 + 20 + 120 filled; the unlimited code is counted apart.
  assert.deepEqual({ issued: s.seatsIssued, filled: s.seatsFilled, unlimited: s.unlimitedCodes }, { issued: 520, filled: 204, unlimited: 1 });
  assert.equal(s.discountGivenMinor, 125_000 + 62_500 + 250_000);
  assert.equal(s.students, 3); // u1, u2 (counted once across two codes), u3
  const college = promoStrip(promoView(rows, parsePromoFilters({ type: "college" })).filtered);
  assert.deepEqual({ codes: college.codes, given: college.discountGivenMinor, students: college.students }, { codes: 1, given: 250_000, students: 1 });
  const none = promoStrip([]);
  assert.deepEqual({ codes: none.codes, given: none.discountGivenMinor, students: none.students }, { codes: 0, given: 0, students: 0 });
});

test("CSV is exactly the on-screen columns, one line per row, for the rows of the list", () => {
  const list = promoView(rows, parsePromoFilters({ view: "past" })).rows;
  const lines = toCsv(list, PROMO_CSV_COLUMNS).replace("﻿", "").trim().split("\r\n");
  assert.equal(lines[0], "Promo,Type,Status,Seats issued,Seats filled,Discount,Date issued,Expiry");
  assert.equal(lines.length, 1 + list.length);
  assert.equal(lines[1], "OLD625,Individual,Expired,100,32,₹625,11 Oct 2026,11 Nov 2026");
  assert.equal(lines[3], "PAUSED,Individual,Inactive,No limit,7,₹625,11 Oct 2026,");
});

test("a full waiver is a 100% percentage code or the full_waiver type; a 100% fixed amount is not one", () => {
  assert.equal(by("e").fullWaiver, true); // JKLU, 100%
  assert.equal(by("a").fullWaiver, false);
  const extra = buildPromoRows([src({ id: "w", code: "FREE-X", discountType: "full_waiver", discountValue: 0 }), src({ id: "f", code: "FIX", discountType: "fixed", discountValue: 100 })], [], NOW);
  assert.deepEqual(extra.map((r) => r.fullWaiver), [true, false]);
});
