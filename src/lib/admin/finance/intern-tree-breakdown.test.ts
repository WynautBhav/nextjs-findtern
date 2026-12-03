import { test } from "node:test";
import assert from "node:assert/strict";

import { internTree, type TreeHire, type TreeScope } from "./intern-tree.ts";
import { treeBreakdown } from "./intern-tree-breakdown.ts";

const NONE = { inr: 0, usd: 0 };
const students = [
  { id: "a", cohort: "full" as const, name: "Asha" },
  { id: "b", cohort: "full" as const, name: "Bilal" },
  { id: "c", cohort: "full" as const },
  { id: "d", cohort: "promo" as const },
  { id: "e", cohort: "college" as const },
  { id: "u", cohort: "unpaid" as const },
];
const hire = (h: Partial<TreeHire> & Pick<TreeHire, "proposalId" | "internId">): TreeHire => ({ track: "internship", band: "standard", fee: NONE, feeOnFile: true, payrollFee: NONE, ...h });
const hires: TreeHire[] = [
  hire({ proposalId: "p1", internId: "a", band: "assured", score: 8.4, fee: { inr: 500_000, usd: 0 }, stipendReceived: { inr: 4_500_000, usd: 0 } }),
  hire({ proposalId: "p2", internId: "a", band: "skilled", score: 7 }),
  hire({ proposalId: "p3", internId: "b", band: null, score: null }),
  hire({ proposalId: "p4", internId: "b", track: "fulltime", band: "assured", channel: "standard", feeRatePct: 8.33, fee: { inr: 6_664_000, usd: 0 } }),
  hire({ proposalId: "p5", internId: "e", track: "fulltime", band: "skilled", channel: "campus", feeRatePct: 1, fee: { inr: 80_000, usd: 0 } }),
  hire({ proposalId: "p6", internId: "e", track: "payroll", band: null }),
];
const input = { students, hires, stipendPaidInr: new Map() };

test("every pop-up has as many rows as its card says, in every scope", () => {
  for (const scope of ["paid", "full", "promo", "college"] as TreeScope[]) {
    const t = internTree(input, scope);
    assert.equal(treeBreakdown(input, scope, "signed").rows.length, t.signedUp);
    assert.equal(treeBreakdown(input, scope, "paid").rows.length, t.paid);
    assert.equal(treeBreakdown(input, scope, "hired").rows.length, t.hires, scope);
    assert.equal(treeBreakdown(input, scope, "t-intern").rows.length, t.internship.hires);
    assert.equal(treeBreakdown(input, scope, "t-ft").rows.length, t.fulltime.hires + t.payroll.hires);
    assert.equal(treeBreakdown(input, scope, "t-none").rows.length, t.notHired);
    assert.equal(treeBreakdown(input, scope, "m-ft").rows.length, t.fulltime.hires + t.payroll.hires);
    for (const g of t.groups) assert.equal(treeBreakdown(input, scope, `g-${g.key}` as "g-full").rows.length, g.count);
    for (const b of t.internship.bands) assert.equal(treeBreakdown(input, scope, `b-${b.id ?? "none"}` as "b-none").rows.length, b.count);
  }
});

test("paid the full fee: 3 internship + 1 full-time = 4 hires from 2 students, all listed", () => {
  const t = internTree(input, "full");
  assert.deepEqual([t.hired, t.internship.hires, t.fulltime.hires, t.hires], [2, 3, 1, 4]);
  assert.equal(treeBreakdown(input, "full", "hired").rows.length, 4);
});

test("hiring fee and stipend are two columns with their total; consulting shows 8.33% vs 1%", () => {
  const m = treeBreakdown(input, "paid", "m-hire");
  const asha = m.rows.find((r) => r.id === "p1")!;
  assert.deepEqual([asha.fee, asha.stipend, asha.total], [500_000, 4_500_000, 5_000_000]);
  assert.deepEqual(asha.band, { band: "assured", score: 8.4 });
  assert.equal(m.rows.find((r) => r.id === "p2")!.total, null);
  const ft = treeBreakdown(input, "paid", "m-ft");
  assert.deepEqual(ft.rows.map((r) => [r.id, (r.channel as { label: string }).label, r.rate]), [["p4", "Standard", 8.33], ["p5", "College virtual drive", 1], ["p6", "Payroll (USD)", 8.33]]);
});

test("every pop-up that names a candidate also shows their email and phone, from the same person", () => {
  const withContact = { ...input, students: students.map((s) => ({ ...s, email: `${s.id}@example.com`, phone: `+91 90000 0000${s.id.length}` })) };
  for (const node of ["signed", "g-full", "paid", "hired", "t-intern", "t-ft", "t-none", "b-assured", "m-hire", "m-ft"] as const) {
    const set = treeBreakdown(withContact, "paid", node);
    const keys = set.columns.map((c) => c.key);
    assert.ok(keys.includes("email") && keys.includes("phone"), `${node} has email and phone columns`);
    for (const r of set.rows) {
      const s = withContact.students.find((x) => r.name === (x.name ?? "Candidate") && r.email === `${x.id}@example.com`);
      assert.ok(s, `${node}: row ${r.id} carries its own person's email`);
      assert.equal(r.phone, s.phone);
      // and its name opens that same person's profile
      assert.equal(r.profile, `/admin/interns/${s.id}`, `${node}: row ${r.id} links its own profile`);
    }
  }
});
