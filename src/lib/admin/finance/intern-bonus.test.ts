import assert from "node:assert/strict";
import test from "node:test";

import { bonusBoardRow, type BonusFacts } from "./intern-bonus.ts";

const hire: BonusFacts = {
  proposalId: "p1", internId: "i1", name: "Romil", email: null, employerId: "e1", company: "Acme", offer: "Data intern",
  band: "skilled", completed: false, completedAt: null, amountMinor: 200_000, payoutId: null, payoutStatus: null, paidAt: null, reference: null, bankProblem: null,
};
const done: BonusFacts = { ...hire, completed: true, completedAt: "2026-12-01T10:00:00Z", payoutId: "po1", payoutStatus: "pending" };

test("pending until the employer marks it completed; Log payment is closed while pending", () => {
  const r = bonusBoardRow(hire);
  assert.deepEqual([r.status, r.canLog, r.blocked], ["pending", false, "Internship not completed yet"]);
});

test("completed and unpaid is upcoming and loggable; paid is paid", () => {
  assert.deepEqual([bonusBoardRow(done).status, bonusBoardRow(done).canLog], ["upcoming", true]);
  const paid = bonusBoardRow({ ...done, payoutStatus: "paid", paidAt: "2026-12-03T10:00:00Z", reference: "UTR1" });
  assert.deepEqual([paid.status, paid.canLog, paid.blocked], ["paid", false, null]);
});

test("an upcoming bonus that cannot be paid from here says why", () => {
  assert.equal(bonusBoardRow({ ...done, payoutStatus: "failed" }).blocked, "Last transfer failed: reopen it on Payouts");
  assert.equal(bonusBoardRow({ ...done, payoutId: null, payoutStatus: null }).blocked, "No bonus payout was created for this completion");
  assert.equal(bonusBoardRow({ ...done, bankProblem: "Intern has no bank details on file" }).blocked, "Intern has no bank details on file");
  for (const f of [{ ...done, payoutStatus: "failed" }, { ...done, bankProblem: "x" }]) assert.equal(bonusBoardRow(f).canLog, false);
  // A payout row without the completion stamp (legacy) still counts as completed.
  assert.equal(bonusBoardRow({ ...hire, payoutId: "po2", payoutStatus: "pending" }).status, "upcoming");
});
