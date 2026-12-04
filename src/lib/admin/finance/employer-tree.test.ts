import { test } from "node:test";
import assert from "node:assert/strict";

import { NO_MONEY, sumMoney, type Money } from "../billing/currency.ts";
import { BRANCHES, employerTree, empTreeBreakdown, nodeMembers, EMP_TREE_NODES, type EmpTreeInput, type TreeEmployer, type TreeOffer } from "./employer-tree.ts";

const inr = (x: number): Money => ({ inr: x, usd: 0 });
const usd = (x: number): Money => ({ inr: 0, usd: x });

/**
 * 24 employers over every branch (owner sketch, 4 Dec 2026):
 * drive: d1..d10 (d9 not onboarded, d10 onboarded with no offer, d1 also hires directly = "both")
 * direct: x1..x14 (x12, x13 not onboarded, x14 + x11 onboarded, no offer)
 */
function fixture(): EmpTreeInput {
  const employers: TreeEmployer[] = [];
  const offers: TreeOffer[] = [];
  const emp = (id: string, onDrive: boolean, onboarded: boolean, received: Money) => employers.push({ id, company: `Co ${id}`, email: `${id}@co.example`, phone: null, onboarded, onDrive, received });
  let k = 0;
  const offer = (employerId: string, o: Partial<TreeOffer>) =>
    offers.push({ proposalId: `p${++k}`, employerId, drive: false, track: "internship", ppo: false, payroll: false, hired: false, fee: NO_MONEY, stipend: NO_MONEY, payrollFee: NO_MONEY, ...o });

  for (let i = 1; i <= 10; i++) emp(`d${i}`, true, i !== 9, inr(i <= 8 ? 1_000_00 * i : 0));
  for (let i = 1; i <= 14; i++) emp(`x${i}`, false, !(i === 12 || i === 13), i <= 10 ? (i % 3 === 0 ? usd(500_00) : inr(2_000_00)) : NO_MONEY);
  // x11 paid for Findtern Pro but sent nothing: money on a "No proposal" employer.
  employers.find((e) => e.id === "x11")!.received = inr(5_000_00);

  // Drive: d1..d8 sent offers.
  for (let i = 1; i <= 8; i++) offer(`d${i}`, { drive: true, hired: i <= 6, fee: i <= 6 ? inr(5_000_00) : NO_MONEY, stipend: i <= 6 ? inr(10_000_00) : NO_MONEY });
  offer("d1", { drive: false }); // d1 also hires directly: "both"
  offer("d2", { drive: true, track: "fulltime", ppo: true, hired: true, fee: inr(12_000_00) }); // converted
  offer("d3", { drive: true, track: "fulltime", ppo: true, payroll: true, hired: true, fee: usd(800_00), payrollFee: usd(300_00) }); // converted → payroll
  offer("d4", { drive: true, track: "fulltime", ppo: true, hired: false }); // conversion offer still open
  offer("d5", { drive: true, track: "fulltime", hired: true, fee: inr(40_000_00) }); // full-time hired
  offer("d6", { drive: true, track: "fulltime", payroll: true, hired: true, fee: usd(1_000_00), payrollFee: usd(400_00) }); // FT hired → payroll
  offer("d7", { drive: true, track: "fulltime", hired: false });

  // Direct: x1..x10 sent offers.
  for (let i = 1; i <= 10; i++) offer(`x${i}`, { hired: i % 2 === 0, fee: i % 2 === 0 ? inr(5_000_00) : NO_MONEY });
  offer("x2", { track: "fulltime", ppo: true, hired: true, fee: inr(9_000_00) });
  offer("x4", { track: "fulltime", ppo: true, payroll: true, hired: true, fee: usd(700_00), payrollFee: usd(200_00) });
  offer("x6", { track: "fulltime", payroll: true, hired: true, fee: usd(900_00), payrollFee: usd(250_00) });
  offer("x6", { track: "fulltime", payroll: true, hired: true, fee: usd(900_00), payrollFee: usd(250_00) });
  offer("x7", { track: "fulltime", hired: true, fee: inr(30_000_00) });
  offer("x8", { track: "fulltime", hired: false });
  // A test employer's offer (not in the list) is counted nowhere.
  offer("ghost", { hired: true, fee: inr(99_00) });
  return { employers, offers };
}

test("every employer lands in one branch and one stage, so each node is the sum of its children (counts and money)", () => {
  const t = employerTree(fixture());
  assert.equal(t.total.count, 24);
  assert.equal(t.drive.all.count + t.direct.all.count, t.total.count);
  assert.deepEqual(sumMoney(t.drive.all.money, t.direct.all.money), t.total.money);
  for (const b of BRANCHES) {
    const x = t[b];
    assert.equal(x.sent.count + x.none.count + x.notOnboarded.count, x.all.count, b);
    assert.deepEqual(sumMoney(sumMoney(x.sent.money, x.none.money), x.notOnboarded.money), x.all.money, b);
  }
  assert.deepEqual([t.drive.all.count, t.drive.sent.count, t.drive.none.count, t.drive.notOnboarded.count], [10, 8, 1, 1]);
  assert.deepEqual([t.direct.all.count, t.direct.sent.count, t.direct.none.count, t.direct.notOnboarded.count], [14, 10, 2, 2]);
  assert.equal(t.direct.none.money.inr, 5_000_00, "a Pro-only employer's money stays on No proposal");
  assert.equal(t.both, 1, "d1 joined a drive and also hired directly");
});

test("full-time hired → payroll and full-time converted → payroll are separate nodes with separate counts and money", () => {
  const t = employerTree(fixture());
  const d = t.drive;
  assert.deepEqual([d.intOffer.count, d.intHired.count, d.converted.count, d.convertedPayroll.count], [9, 6, 2, 1]);
  assert.deepEqual([d.ftOffer.count, d.ftHired.count, d.ftPayroll.count], [3, 2, 1]);
  assert.deepEqual(d.converted.money, { inr: 12_000_00, usd: 800_00 });
  assert.deepEqual(d.convertedPayroll.money, usd(300_00));
  assert.deepEqual(d.ftHired.money, { inr: 40_000_00, usd: 1_000_00 });
  assert.deepEqual(d.ftPayroll.money, usd(400_00));
  assert.equal(d.openConversions, 1);

  const x = t.direct;
  assert.deepEqual([x.intOffer.count, x.intHired.count, x.converted.count, x.convertedPayroll.count], [10, 5, 2, 1]);
  assert.deepEqual([x.ftOffer.count, x.ftHired.count, x.ftPayroll.count], [4, 3, 2]);
  assert.deepEqual(x.ftPayroll.money, usd(500_00));
  assert.deepEqual(x.convertedPayroll.money, usd(200_00));
  assert.deepEqual(x.intHired.money, inr(25_000_00));
  assert.equal(x.ftHired.employers, 2, "x6 hired two on payroll: two hires, one employer");
});

test("₹ and $ are never added together", () => {
  const t = employerTree(fixture());
  assert.ok(t.total.money.usd > 0 && t.total.money.inr > 0);
  assert.equal(t.direct.all.money.usd, 3 * 500_00); // x3, x6, x9
});

test("every node's pop-up holds exactly as many rows as the node's count", () => {
  const input = fixture();
  const t = employerTree(input);
  for (const key of EMP_TREE_NODES) {
    const m = nodeMembers(input, key);
    const stat = key === "total" ? t.total : t[key.split("-")[0] as "drive" | "direct"][STAT_OF[key.split("-").slice(1).join("-") || "all"]];
    assert.equal(m.kind === "employers" ? m.employers.length : m.offers.length, stat.count, key);
    assert.equal(empTreeBreakdown(input, key).rows.length, stat.count, `${key} pop-up`);
  }
});

const STAT_OF: Record<string, "all" | "sent" | "none" | "notOnboarded" | "intOffer" | "intHired" | "converted" | "convertedPayroll" | "ftOffer" | "ftHired" | "ftPayroll"> = {
  all: "all",
  sent: "sent",
  none: "none",
  noonb: "notOnboarded",
  int: "intOffer",
  "int-hired": "intHired",
  conv: "converted",
  "conv-pay": "convertedPayroll",
  ft: "ftOffer",
  "ft-hired": "ftHired",
  "ft-pay": "ftPayroll",
};

test("a node's pop-up keeps ₹ and $ in their own columns and adds up to the node's money", () => {
  const input = fixture();
  const t = employerTree(input);
  const ds = empTreeBreakdown(input, "direct-ft-pay");
  assert.deepEqual(ds.columns.slice(-2).map((c) => c.kind), ["money", "usd"]);
  const usdSum = ds.rows.reduce((n, r) => n + (typeof r.usd === "number" ? r.usd : 0), 0);
  assert.equal(usdSum, t.direct.ftPayroll.money.usd);
  assert.equal(ds.title, "Direct › Payroll (full-time hired)");
});
