import { test } from "node:test";
import assert from "node:assert/strict";

import { internTree, type TreeHire } from "./intern-tree.ts";

const NONE = { inr: 0, usd: 0 };
const students = [
  { id: "a", cohort: "full" as const },
  { id: "b", cohort: "full" as const },
  { id: "c", cohort: "full" as const },
  { id: "d", cohort: "promo" as const },
  { id: "e", cohort: "waived" as const },
  { id: "f", cohort: "college" as const },
  { id: "g", cohort: "college" as const },
  { id: "h", cohort: "unpaid" as const },
  { id: "i", cohort: "unpaid" as const },
];
const hire = (h: Partial<TreeHire> & Pick<TreeHire, "proposalId" | "internId">): TreeHire => ({ track: "internship", band: "standard", fee: NONE, feeOnFile: true, payrollFee: NONE, ...h });
const hires: TreeHire[] = [
  hire({ proposalId: "p1", internId: "a", band: "standard", fee: { inr: 500_000, usd: 0 } }),
  hire({ proposalId: "p2", internId: "a", band: "skilled", fee: { inr: 0, usd: 5_000 } }), // second internship, same intern
  hire({ proposalId: "p3", internId: "b", band: "assured", feeOnFile: false }),
  hire({ proposalId: "p4", internId: "d", band: null, fee: { inr: 200_000, usd: 0 } }),
  hire({ proposalId: "p5", internId: "f", track: "fulltime", band: null, fee: { inr: 1_200_000, usd: 0 } }),
  hire({ proposalId: "p6", internId: "g", track: "payroll", band: null, fee: { inr: 0, usd: 400_000 }, payrollFee: { inr: 0, usd: 30_000 } }), // a USD hire pays the 8.33% too
  hire({ proposalId: "p7", internId: "h", band: "standard" }), // hired but fee never settled
];
const stipendPaidInr = new Map([["a", 1_600_000], ["b", 800_000], ["d", 100], ["h", 999]]);
const input = { students, hires, stipendPaidInr };

test("the four fee groups partition everyone who signed up; a 100% waiver code counts as promo", () => {
  const t = internTree(input);
  assert.equal(t.signedUp, 9);
  assert.deepEqual(t.groups.map((g) => [g.key, g.count]), [["full", 3], ["promo", 2], ["college", 2], ["unpaid", 2]]);
  assert.equal(t.groups.reduce((n, g) => n + g.count, 0), t.signedUp);
  assert.equal(t.groups.find((g) => g.key === "promo")?.waived, 1);
});

test("everyone who paid: bands sum to internship hires, money kept per currency, stipend once per intern", () => {
  const t = internTree(input, "paid");
  assert.equal(t.paid, 7);
  assert.equal(t.internship.hires, 4);
  // a was hired twice: 3 students, 4 hires. The flows out of "Paid" are students and add up with "not hired".
  assert.equal(t.internship.students, 3);
  assert.equal(t.internship.feeNotOnFile, 1);
  assert.equal(t.hired, 5);
  assert.equal(t.hired + t.notHired, t.paid);
  // Hires, not students: a was hired twice, so 4 internship + 1 full-time + 1 payroll = 6 hires from 5 students.
  assert.equal(t.hires, t.internship.hires + t.fulltime.hires + t.payroll.hires);
  assert.equal(t.hires, 6);
  assert.deepEqual(t.internship.bands.map((b) => [b.label, b.count]), [["Espresso", 1], ["Cappuccino", 1], ["Latte", 1], ["No score yet", 1]]);
  assert.equal(t.internship.bands.reduce((n, b) => n + b.count, 0), t.internship.hires);
  assert.deepEqual(t.internship.hiringFee, { inr: 700_000, usd: 5_000 });
  assert.equal(t.internship.stipendInr, 1_600_000 + 800_000 + 100);
  assert.deepEqual([t.fulltime.hires, t.fulltime.consultancyFee], [1, { inr: 1_200_000, usd: 400_000 }]);
  // The consulting fee is every full-time hire's, payroll ones included: the card it hangs off counts them all.
  assert.deepEqual([t.payroll.hires, t.payroll.payrollFee], [1, { inr: 0, usd: 30_000 }]);
  // a, b, d, f, g hired; c and e not.
  assert.equal(t.notHired, 2);
  assert.equal(t.outsideScope, 1);
});

test("same as above: a group re-roots the same breakdown on its own students", () => {
  const full = internTree(input, "full");
  assert.equal(full.paid, 3);
  assert.equal(full.internship.hires, 3);
  assert.equal(full.fulltime.hires + full.payroll.hires, 0);
  assert.equal(full.notHired, 1);
  assert.equal(full.outsideScope, 0);
  const college = internTree(input, "college");
  assert.deepEqual([college.paid, college.internship.hires, college.fulltime.hires, college.payroll.hires, college.notHired], [2, 0, 1, 1, 0]);
  const promo = internTree(input, "promo");
  assert.deepEqual([promo.paid, promo.internship.hires, promo.notHired], [2, 1, 1]);
  // The scopes add up to "everyone who paid".
  const parts = [full, promo, college];
  assert.equal(parts.reduce((n, t) => n + t.internship.hires, 0), internTree(input).internship.hires);
  assert.equal(parts.reduce((n, t) => n + t.paid, 0), internTree(input).paid);
});

test("no band row for missing scores when every offer stored one; zeros stay zeros", () => {
  const t = internTree({ students: [{ id: "x", cohort: "full" }], hires: [], stipendPaidInr: new Map() });
  assert.deepEqual(t.internship.bands.map((b) => b.count), [0, 0, 0]);
  assert.deepEqual(t.internship.hiringFee, NONE);
  assert.equal(t.notHired, 1);
});
