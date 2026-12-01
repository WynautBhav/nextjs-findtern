import assert from "node:assert/strict";
import test from "node:test";

import { availableMinor, withdrawalProblem } from "./money.ts";
import { collegeBalanceFrom, payoutAlertText, payoutBreakdown, type WalletEntry } from "./balance.ts";

let n = 0;
const day = (d: number) => new Date(Date.UTC(2026, 9, d));
const incentive = (name: string, minor: number, d: number, bandId = "skilled"): WalletEntry => ({ id: `e${++n}`, kind: "incentive", amountMinor: minor, at: day(d), internId: `u-${name}`, internName: name, role: "Marketing intern", bandId, completedAt: day(d) });
const debit = (kind: "payout" | "rollover" | "adjustment", minor: number, d: number): WalletEntry => ({ id: `e${++n}`, kind, amountMinor: minor, at: day(d), internId: null, internName: null, role: null, bandId: null, completedAt: null });

// 25 interns across the three bands: 10 x 500, 10 x 1000, 5 x 1500 rupees (paise below).
const BANDS: [string, number][] = [["standard", 50_000], ["skilled", 100_000], ["assured", 150_000]];
const interns = Array.from({ length: 25 }, (_, i) => {
  const [band, minor] = BANDS[i < 10 ? 0 : i < 20 ? 1 : 2];
  return incentive(`Intern ${i + 1}`, minor, i + 1, band);
});
const accrued = 10 * 50_000 + 10 * 100_000 + 5 * 150_000; // 2,000,000 paise

test("accrued, withdrawn, rolled over and net add up to the wallet balance; owed and net follow", () => {
  const entries = [...interns, debit("payout", -300_000, 26), debit("rollover", -200_000, 27), debit("adjustment", 10_000, 28)];
  const b = collegeBalanceFrom({ entries, owesFindternMinor: 944_000 });
  assert.equal(b.accruedMinor, accrued);
  assert.equal(b.withdrawnMinor, 300_000);
  assert.equal(b.rolledOverMinor, 200_000);
  assert.equal(b.adjustmentMinor, 10_000);
  assert.equal(b.netMinor, accrued + 10_000 - 300_000 - 200_000);
  assert.equal(b.netMinor, entries.reduce((s, e) => s + e.amountMinor, 0), "net is exactly the wallet balance");
  assert.equal(b.owesFindternMinor, 944_000);
  assert.equal(b.netAfterOwesMinor, b.netMinor - 944_000, "Findtern owes college minus college owes Findtern");
});

test("every completed intern is listed, newest first, not just 20, and pages add up to the total", () => {
  const entries = [...interns, debit("payout", -100_000, 26)];
  const seen: string[] = [];
  let bonus = 0;
  const first = collegeBalanceFrom({ entries, owesFindternMinor: 0, page: 1, per: 10 });
  assert.equal(first.internCount, 25);
  assert.equal(first.pages, 3);
  for (let p = 1; p <= first.pages; p++) {
    const page = collegeBalanceFrom({ entries, owesFindternMinor: 0, page: p, per: 10 });
    for (const r of page.interns) { seen.push(r.internId ?? ""); bonus += r.bonusMinor; }
    assert.equal(page.accruedMinor, accrued, "totals do not change with the page");
  }
  assert.equal(new Set(seen).size, 25);
  assert.equal(bonus, accrued, "the pages' bonuses sum to total accrued");
  assert.equal(first.interns[0].name, "Intern 25", "newest completion first");
  assert.equal(collegeBalanceFrom({ entries, owesFindternMinor: 0, page: 99, per: 10 }).page, 3, "a page past the end clamps");
  assert.equal(collegeBalanceFrom({ entries: [], owesFindternMinor: 0 }).pages, 1);
});

test("a college with nothing owes and is owed nothing", () => {
  const b = collegeBalanceFrom({ entries: [], owesFindternMinor: 0 });
  assert.deepEqual([b.accruedMinor, b.withdrawnMinor, b.rolledOverMinor, b.netMinor, b.netAfterOwesMinor], [0, 0, 0, 0, 0]);
});

test("a withdrawal's breakdown names interns oldest first and sums to the amount", () => {
  const entries = [...interns];
  // 1,250,000 paise: first 10 x 500 (500,000) + 7 x 1000 (700,000) + a half of the 18th (50,000).
  const lines = payoutBreakdown({ entries, amountMinor: 1_250_000 });
  assert.equal(lines.reduce((s, l) => s + l.allocatedMinor, 0), 1_250_000);
  assert.equal(lines[0].name, "Intern 1");
  assert.equal(lines.length, 18);
  assert.equal(lines.at(-1)?.allocatedMinor, 50_000);
  assert.equal(lines.at(-1)?.bonusMinor, 100_000, "a part-used bonus still shows its full amount");
});

test("a breakdown skips what earlier withdrawals and rollovers already used, and still sums to the amount", () => {
  const entries = [...interns, debit("payout", -500_000, 26), debit("rollover", -300_000, 27)];
  const lines = payoutBreakdown({ entries, amountMinor: 400_000 });
  assert.equal(lines.reduce((s, l) => s + l.allocatedMinor, 0), 400_000);
  // 800,000 used: Interns 1-10 (500,000) and 3 of the next (300,000); the amount starts on Intern 14.
  assert.equal(lines[0].name, "Intern 14");
});

test("an amount larger than what interns earned still sums, with the rest as one balance line", () => {
  const lines = payoutBreakdown({ entries: [incentive("A", 100_000, 1)], amountMinor: 130_000 });
  assert.equal(lines.reduce((s, l) => s + l.allocatedMinor, 0), 130_000);
  assert.equal(lines.at(-1)?.internId, null);
});

test("the withdrawal alert reads 'College <name> is expecting a payout of <amount>'", () => {
  assert.equal(payoutAlertText("JK Lakshmipat University", 1_250_000), "College JK Lakshmipat University is expecting a payout of ₹12,500");
  assert.equal(payoutAlertText("NIT", 150_050), "College NIT is expecting a payout of ₹1,500.50");
});

test("after a rollover the college can only withdraw what is left: the amount it asks is checked against the balance after rollovers", () => {
  const entries = [incentive("A", 150_000, 1, "assured"), incentive("B", 100_000, 2), debit("rollover", -120_000, 3)];
  const net = collegeBalanceFrom({ entries, owesFindternMinor: 0 }).netMinor;
  assert.equal(net, 130_000);
  // The withdraw route sums the same wallet entries (sum of all kinds), so it sees 130,000, not 250,000.
  assert.equal(entries.reduce((s, e) => s + e.amountMinor, 0), net);
  assert.equal(withdrawalProblem({ amountMinor: 130_000, availableMinor: availableMinor(net, 0), hasBank: true }), null);
  assert.match(withdrawalProblem({ amountMinor: 130_001, availableMinor: availableMinor(net, 0), hasBank: true }) ?? "", /more than your available balance/);
});
