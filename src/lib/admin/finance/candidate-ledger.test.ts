import { test } from "node:test";
import assert from "node:assert/strict";

import { candidateLedger, ledgerFilter, type LedgerInput } from "./candidate-ledger.ts";

const people = [
  { id: "romil", name: "Romil Shah", email: "romil@example.com", phone: "+91 90000 00001" },
  { id: "asha", name: "Asha Rao", email: null, phone: null },
  { id: "dev", name: "Dev Jain", email: "dev@example.com", phone: null },
  { id: "nohire", name: "No Hire", email: "n@example.com", phone: null },
];
const input: LedgerInput = {
  people,
  hires: [
    { proposalId: "i1", internId: "romil", company: "Northwind", role: "Data intern", track: "internship", months: 3, startDate: "2026-08-03", completed: true, annualCtcMinor: null },
    { proposalId: "i2", internId: "romil", company: "Meridian", role: "ML intern", track: "internship", months: 2, startDate: "2026-11-02", completed: false, annualCtcMinor: null },
    { proposalId: "d1", internId: "romil", company: "Northwind", role: "Analyst", track: "direct", months: 0, startDate: "2026-12-01", completed: false, annualCtcMinor: 60_000_000 },
    { proposalId: "p1", internId: "asha", company: "Harbor & Pine", role: "Data Engineer", track: "payroll", months: 0, startDate: "2026-10-05", completed: false, annualCtcMinor: 480_000 * 100 },
    { proposalId: "i3", internId: "dev", company: "Kestrel", role: "Design intern", track: "internship", months: 1, startDate: "2026-11-20", completed: false, annualCtcMinor: null },
  ],
  payouts: [
    { id: "s1", internId: "romil", proposalId: "i1", kind: "stipend", amountMinor: 1_500_000, currency: "INR", paidAt: "2026-09-05", reference: "PAY1" },
    { id: "s2", internId: "romil", proposalId: "i1", kind: "stipend", amountMinor: 1_406_200, currency: "INR", paidAt: "2026-10-05", reference: "PAY2" },
    { id: "b1", internId: "romil", proposalId: "i1", kind: "completion_bonus", amountMinor: 150_000, currency: "INR", paidAt: "2026-11-06", reference: "BON1" },
    { id: "s3", internId: "romil", proposalId: "i2", kind: "stipend", amountMinor: 1_000_000, currency: "INR", paidAt: "2026-12-02", reference: "PAY3" },
    { id: "r1", internId: "asha", proposalId: "p1", kind: "payroll", amountMinor: 33_600_000, currency: "INR", paidAt: "2026-11-09", reference: "WIRE1" },
    { id: "r2", internId: "asha", proposalId: "p1", kind: "payroll", amountMinor: 33_600_000, currency: "INR", paidAt: "2026-12-01", reference: "WIRE2" },
    // A stipend with no internship on file still counts for its candidate, on its own line.
    { id: "s4", internId: "dev", proposalId: null, kind: "stipend", amountMinor: 500_000, currency: "INR", paidAt: "2026-11-30", reference: null },
  ],
};

test("every candidate's total is exactly the sum of their breakdown lines", () => {
  const rows = candidateLedger(input);
  for (const r of rows) assert.equal(r.totalMinor, r.lines.reduce((n, l) => n + l.valueMinor, 0), r.name);
  const romil = rows.find((r) => r.internId === "romil")!;
  // Internship 1: two stipends + its completion bonus; internship 2: one stipend; direct CTC 6,00,000.
  assert.deepEqual(romil.lines.map((l) => [l.kind, l.proposalId, l.valueMinor]), [
    ["internship", "i1", 1_500_000 + 1_406_200 + 150_000],
    ["internship", "i2", 1_000_000],
    ["direct", "d1", 60_000_000],
  ]);
  assert.equal(romil.totalMinor, 1_500_000 + 1_406_200 + 150_000 + 1_000_000 + 60_000_000);
  assert.deepEqual([romil.internships, romil.internshipsCompleted, romil.fullTimeOffers, romil.status], [2, 1, 1, "placed"]);
  assert.equal(romil.lastPayoutAt, "2026-12-02");
});

test("managed payroll counts the salary paid out, never the CTC; a stray stipend keeps its own line", () => {
  const rows = candidateLedger(input);
  const asha = rows.find((r) => r.internId === "asha")!;
  assert.deepEqual(asha.lines.map((l) => [l.kind, l.valueMinor, l.payouts.length]), [["payroll", 67_200_000, 2]]);
  assert.equal(asha.status, "payroll");
  const dev = rows.find((r) => r.internId === "dev")!;
  assert.deepEqual(dev.lines.map((l) => [l.kind, l.proposalId, l.valueMinor]), [["internship", "i3", 0], ["unlinked", null, 500_000]]);
  assert.equal(dev.status, "interning");
});

test("only candidates hired through Findtern are listed, highest total first; missing contacts stay null", () => {
  const rows = candidateLedger(input);
  assert.deepEqual(rows.map((r) => r.internId), ["asha", "romil", "dev"]);
  assert.equal(rows.find((r) => r.internId === "asha")!.email, null);
});

test("filters: full-time, payroll vs direct, internship only, earnings brackets", () => {
  const rows = candidateLedger(input);
  const ids = (f: Parameters<typeof ledgerFilter>[1]) => rows.filter((r) => ledgerFilter(r, f)).map((r) => r.internId);
  assert.deepEqual(ids("fulltime"), ["asha", "romil"]);
  assert.deepEqual(ids("payroll"), ["asha"]);
  assert.deepEqual(ids("direct"), ["romil"]);
  assert.deepEqual(ids("internship_only"), ["dev"]);
  assert.deepEqual(ids("under_50k"), ["dev"]);
  assert.deepEqual(ids("over_5l"), ["asha", "romil"]);
  assert.deepEqual(ids("all"), ["asha", "romil", "dev"]);
});
