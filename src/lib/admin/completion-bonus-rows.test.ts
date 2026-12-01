import assert from "node:assert/strict";
import { test } from "node:test";

import { bonusStatusOf, bonusTotals, filterBonuses, type BonusRow } from "./completion-bonus-rows.ts";

const row = (id: string, payoutStatus: string | null, over: Partial<BonusRow> = {}): BonusRow => ({
  proposalId: id,
  internId: `i-${id}`,
  internName: `Intern ${id}`,
  internEmail: `${id}@x.test`,
  employerId: "e1",
  companyName: "Acme",
  projectName: "Data",
  completedAt: new Date("2026-11-20T10:00:00Z"),
  bandId: payoutStatus ? "skilled" : null,
  amountMinor: payoutStatus ? 200000 : null,
  payoutId: payoutStatus ? `pay-${id}` : null,
  payoutStatus,
  referenceId: payoutStatus === "paid" ? "UTR" : null,
  paidAt: payoutStatus === "paid" ? new Date("2026-11-25T10:00:00Z") : null,
  ...over,
});

const rows = [
  row("a", "pending"),
  row("b", "paid"),
  row("c", null),
  row("d", "failed", { amountMinor: 150000, bandId: "standard" }),
  row("e", "pending", { amountMinor: 250000, bandId: "assured" }),
  row("f", "paid", { companyName: "Zeta Labs" }),
];

test("status is Not created, Pending, Paid (or Failed), from the one payout row", () => {
  assert.equal(bonusStatusOf(null), "not_created");
  assert.equal(bonusStatusOf(undefined), "not_created");
  assert.equal(bonusStatusOf("pending"), "pending");
  assert.equal(bonusStatusOf("PAID"), "paid");
  assert.equal(bonusStatusOf("failed"), "failed");
  assert.equal(bonusStatusOf("cancelled"), "pending", "anything else still owes the intern the money");
});

test("Eligible-not-paid is everything unpaid; Paid is exactly the paid rows; All is both", () => {
  assert.deepEqual(filterBonuses(rows, "owed", "").map((r) => r.proposalId), ["a", "c", "d", "e"]);
  assert.deepEqual(filterBonuses(rows, "paid", "").map((r) => r.proposalId), ["b", "f"]);
  assert.equal(filterBonuses(rows, "all", "").length, rows.length);
  assert.equal(filterBonuses(rows, "owed", "").length + filterBonuses(rows, "paid", "").length, rows.length);
});

test("search matches the intern, email, company or project; every word must match", () => {
  assert.deepEqual(filterBonuses(rows, "all", "zeta").map((r) => r.proposalId), ["f"]);
  assert.deepEqual(filterBonuses(rows, "all", "c@x.test").map((r) => r.proposalId), ["c"]);
  assert.deepEqual(filterBonuses(rows, "paid", "acme").map((r) => r.proposalId), ["b"]);
});

test("tiles add up to the list they open: counts and money by state, never 1-of-1", () => {
  const t = bonusTotals(rows);
  assert.deepEqual(t, { owedCount: 4, owedMinor: 200000 + 150000 + 250000, paidCount: 2, paidMinor: 400000, notCreatedCount: 1, total: 6 });
  assert.equal(t.owedCount, filterBonuses(rows, "owed", "").length);
  assert.equal(t.paidCount, filterBonuses(rows, "paid", "").length);
  assert.equal(t.owedCount + t.paidCount, t.total);
  assert.deepEqual(bonusTotals([]), { owedCount: 0, owedMinor: 0, paidCount: 0, paidMinor: 0, notCreatedCount: 0, total: 0 });
});
