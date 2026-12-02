import assert from "node:assert/strict";
import { test } from "node:test";

import { PAYROLL_FEE_USD_MINOR } from "../../checkout.ts";
import { payrollRows, payrollStrip, type PayrollHire } from "./intern-payroll.ts";

const inv = (o: Partial<PayrollHire["invoices"][number]> & { periodStart: string }) => ({ status: "paid" as const, periodEnd: o.periodStart.slice(0, 8) + "28", totalMinor: 400_000 + PAYROLL_FEE_USD_MINOR, passThroughMinor: 400_000, issuedAt: `${o.periodStart.slice(0, 8)}29T06:00:00.000Z`, ...o });
const hire = (o: Partial<PayrollHire> & { proposalId: string }): PayrollHire => ({ internId: `i_${o.proposalId}`, internName: `Intern ${o.proposalId}`, internEmail: `${o.proposalId}@x.in`, company: "Globex Inc", annualCtcMinor: 4_800_000, invoices: [], salary: [], draft: null, ...o });

const NOW = new Date("2026-12-02T06:00:00.000Z");
const hires: PayrollHire[] = [
  hire({
    proposalId: "a",
    internName: "Asha Rao",
    invoices: [
      inv({ periodStart: "2026-10-01" }),
      inv({ periodStart: "2026-11-01", status: "paid" }),
      inv({ periodStart: "2026-11-01", status: "void", issuedAt: "2026-11-29T05:00:00.000Z" }),
    ],
    salary: [
      { amountMinor: 33_000_000, paidAt: "2026-10-30T06:00:00.000Z" },
      { amountMinor: 33_000_000, paidAt: "2026-11-30T06:00:00.000Z" },
    ],
  }),
  hire({ proposalId: "b", internName: "Ben Hall", company: "Initech", annualCtcMinor: 6_000_000, invoices: [inv({ periodStart: "2026-11-01", status: "due", issuedAt: "2026-12-01T06:00:00.000Z", totalMinor: 500_000 + PAYROLL_FEE_USD_MINOR, passThroughMinor: 500_000 })], salary: [{ amountMinor: 41_000_000, paidAt: "2026-12-01T06:00:00.000Z" }] }),
  hire({ proposalId: "c", internName: "Chen Li", annualCtcMinor: null, draft: { start: "2026-11-01", end: "2026-11-30", lines: [] } }),
];

test("one row per placement: monthly salary is CTC / 12, the fee is the payroll fee, the last invoice is the latest period", () => {
  const rows = payrollRows(hires);
  assert.equal(rows.length, 3);
  const [asha, ben, chen] = rows;
  assert.equal(asha.monthlyMinor, 400_000);
  assert.equal(asha.feeMinor, PAYROLL_FEE_USD_MINOR);
  assert.deepEqual(asha.lastInvoice, { month: "Nov 2026", status: "paid" }, "a paid invoice beats the voided one for the same month");
  assert.equal(ben.monthlyMinor, 500_000);
  assert.deepEqual(ben.lastInvoice, { month: "Nov 2026", status: "due" });
  assert.equal(chen.monthlyMinor, null);
  assert.equal(chen.lastInvoice, null);
  assert.equal(chen.invoicedMinor, 0, "nothing invoiced is a real zero");
  assert.ok(chen.draft, "an approved period with no invoice can be invoiced");
});

test("invoiced to date skips void invoices; fees received count paid invoices less the salary passed through", () => {
  const [asha, ben, chen] = payrollRows(hires);
  assert.equal(asha.invoicedMinor, 2 * (400_000 + PAYROLL_FEE_USD_MINOR));
  assert.equal(asha.feesReceivedMinor, 2 * PAYROLL_FEE_USD_MINOR);
  assert.equal(ben.invoicedMinor, 500_000 + PAYROLL_FEE_USD_MINOR);
  assert.equal(ben.feesReceivedMinor, 0, "an unpaid invoice has brought in nothing yet");
  assert.equal(chen.feesReceivedMinor, 0);
});

test("salary paid out sums the payroll payments in rupees and names the last day", () => {
  const [asha, ben, chen] = payrollRows(hires);
  assert.equal(asha.salaryPaidMinor, 66_000_000);
  assert.equal(asha.lastSalaryPaidAt, "2026-11-30T06:00:00.000Z");
  assert.equal(ben.salaryPaidMinor, 41_000_000);
  assert.equal(chen.salaryPaidMinor, 0);
  assert.equal(chen.lastSalaryPaidAt, null);
});

test("the strip adds up the rows: hires, invoiced this India month, fees received, salary paid out", () => {
  const rows = payrollRows(hires);
  const s = payrollStrip(hires, NOW);
  assert.equal(s.hires, 3);
  // December (India): only Ben's invoice was issued on 1 Dec; the void one is not invoiced.
  assert.equal(s.invoicedThisMonthMinor, 500_000 + PAYROLL_FEE_USD_MINOR);
  assert.equal(s.feesReceivedMinor, rows.reduce((n, r) => n + r.feesReceivedMinor, 0));
  assert.equal(s.feesReceivedMinor, 2 * PAYROLL_FEE_USD_MINOR);
  assert.equal(s.salaryPaidMinor, rows.reduce((n, r) => n + r.salaryPaidMinor, 0));
  assert.equal(s.salaryPaidMinor, 107_000_000);
  assert.equal(payrollStrip([], NOW).hires, 0);
  // The strip follows the search.
  const ben = payrollStrip(hires, NOW, "initech");
  assert.deepEqual(ben, { hires: 1, invoicedThisMonthMinor: 500_000 + PAYROLL_FEE_USD_MINOR, feesReceivedMinor: 0, salaryPaidMinor: 41_000_000 });
});

test("rows search by candidate and company", () => {
  assert.deepEqual(payrollRows(hires, "initech").map((r) => r.proposalId), ["b"]);
  assert.deepEqual(payrollRows(hires, "asha").map((r) => r.proposalId), ["a"]);
  assert.equal(payrollRows(hires, "zzz").length, 0);
});
