import { test } from "node:test";
import assert from "node:assert/strict";

import { withLastPayment, daysLeftLabel, extendBase, filterPro, NO_PRO_FILTERS, proFacets, proGstOf, proStatusOf, type ProTableRow } from "./employer-pro-table.ts";

const row = (i: number, over: Partial<ProTableRow> = {}): ProTableRow => ({
  employerId: `e${i}`, company: `Co ${i}`, email: `c${i}@co.example`, phone: null, status: "active", active: true,
  startedAt: "2026-10-01T05:00:00.000Z", endsAt: "2027-09-30T18:29:59.999Z", daysLeft: 300, source: null, amountMinor: 1_180_000,
  feeExGstMinor: 1_000_000, gstMinor: 180_000, cgstMinor: 90_000, sgstMinor: 90_000, igstMinor: 0, currency: "INR",
  paymentRowId: null, orderRef: null, note: "", revokedAt: null, ...over,
});

test("status: running (expiring too) is Active; past is Expired; revoked wins", () => {
  assert.equal(proStatusOf(row(1)), "active");
  assert.equal(proStatusOf(row(2, { status: "expiring", daysLeft: 5 })), "active");
  assert.equal(proStatusOf(row(3, { status: "expired", active: false, daysLeft: null })), "expired");
  assert.equal(proStatusOf(row(4, { status: "revoked", active: false, revokedAt: "2026-11-01T00:00:00.000Z" })), "revoked");
});

test("days left: the count, 0 on the last day, Expired when past, — once revoked", () => {
  assert.equal(daysLeftLabel(row(1)), "300");
  assert.equal(daysLeftLabel(row(2, { daysLeft: 0 })), "0");
  assert.equal(daysLeftLabel(row(3, { status: "expired", active: false, daysLeft: null })), "Expired");
  assert.equal(daysLeftLabel(row(4, { status: "revoked", active: false, daysLeft: null })), "—");
});

test("GST: CGST + SGST, IGST, or none (dollars, grants)", () => {
  assert.equal(proGstOf(row(1)), "cgst");
  assert.equal(proGstOf(row(2, { cgstMinor: 0, sgstMinor: 0, igstMinor: 180_000 })), "igst");
  assert.equal(proGstOf(row(3, { cgstMinor: null, sgstMinor: null, igstMinor: null, gstMinor: null, currency: "USD" })), "none");
});

test("filters: status, currency, GST and a date range on start or end; pills count with the others kept (24 rows)", () => {
  const rows: ProTableRow[] = [];
  for (let i = 1; i <= 24; i += 1) {
    rows.push(row(i, {
      status: i % 6 === 0 ? "revoked" : i % 4 === 0 ? "expired" : "active",
      active: !(i % 6 === 0 || i % 4 === 0),
      revokedAt: i % 6 === 0 ? "2026-11-01T00:00:00.000Z" : null,
      currency: i % 3 === 0 ? "USD" : "INR",
      cgstMinor: i % 3 === 0 ? null : i % 2 ? 90_000 : 0,
      sgstMinor: i % 3 === 0 ? null : i % 2 ? 90_000 : 0,
      igstMinor: i % 3 === 0 ? null : i % 2 ? 0 : 180_000,
      startedAt: `2026-${String((i % 12) + 1).padStart(2, "0")}-10T05:00:00.000Z`,
    }));
  }
  const usd = filterPro(rows, { ...NO_PRO_FILTERS, currency: "USD" });
  assert.equal(usd.length, 8);
  assert.ok(usd.every((r) => proGstOf(r) === "none"));
  const f = { ...NO_PRO_FILTERS, status: "active" as const };
  const facets = proFacets(rows, f);
  assert.equal(facets.currency.INR + facets.currency.USD, facets.currency.all);
  assert.equal(facets.status.active + facets.status.expired + facets.status.revoked, 24);
  assert.equal(facets.currency.all, filterPro(rows, f).length);
  // Start dates in October 2026 only (i % 12 === 9: rows 9 and 21).
  const oct = filterPro(rows, { ...NO_PRO_FILTERS, from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(oct.map((r) => r.employerId), ["e9", "e21"]);
  // By end date: every row ends 30 Sep 2027 (IST), so a range on it keeps them all.
  assert.equal(filterPro(rows, { ...NO_PRO_FILTERS, dateBy: "end", from: "2027-09-30", to: "2027-09-30" }).length, 24);
});

test("extend counts from the current end while it is ahead, else from today", () => {
  assert.equal(extendBase("2027-01-31T18:29:59.999Z", "2026-12-04"), "2027-01-31");
  assert.equal(extendBase("2026-11-30T18:29:59.999Z", "2026-12-04"), "2026-12-04");
  assert.equal(extendBase(null, "2026-12-04"), "2026-12-04");
});

test("after an Extend the row still shows the payment it was bought with; a pure grant stays Granted", () => {
  const extended = withLastPayment(row(1, { source: "manual", amountMinor: null, feeExGstMinor: null, gstMinor: null, cgstMinor: null, sgstMinor: null, igstMinor: null, currency: null, lastPayment: { amountMinor: 944_000, exGstMinor: 800_000, gstMinor: 144_000, cgstMinor: 0, sgstMinor: 0, igstMinor: 144_000, currency: "INR" } }));
  assert.equal(extended.grantedEnd, true);
  assert.equal(extended.amountMinor, 944_000);
  assert.equal(proGstOf(extended), "igst");
  assert.equal(extended.currency, "INR");
  const granted = withLastPayment(row(2, { source: "manual", amountMinor: null, feeExGstMinor: null, gstMinor: null, cgstMinor: null, sgstMinor: null, igstMinor: null, currency: null, lastPayment: null }));
  assert.equal(granted.amountMinor, null);
  assert.equal(proGstOf(granted), "none");
});
