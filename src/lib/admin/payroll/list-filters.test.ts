import assert from "node:assert/strict";
import { test } from "node:test";

import { sortRows, type SortKey } from "../finance/multi-sort.ts";
import type { LegStatus, PayrollDto, PayrollMonthDto } from "./contract.ts";
import { payrollInsightNumbers } from "./insights.ts";
import { DEFAULT_SORT, filterPayrolls, legView, NO_PAYROLL_FILTERS, payrollEmployers, payrollFacets, payrollSortValues, tenureBucket } from "./list-filters.ts";

const TODAY = "2026-12-05";
const L: LegStatus[] = ["paid", "pending", "overdue"];

const month = (m: string, employer: LegStatus, candidate: LegStatus): PayrollMonthDto => ({
  month: m, index: 1, timesheetDue: m, timesheetSubmittedOn: null, sla: "pending",
  employerDue: m, employerReceivedOn: employer === "paid" ? m : null, employerStatus: employer,
  candidateDue: m, candidatePaidOn: candidate === "paid" ? m : null, candidateStatus: candidate,
  salaryPaidMinor: null, invoice: null, invoiceSentAt: null, lastFollowUpAt: null, nudgeCount: 0,
});

/** 24 payrolls: 8 USD and 16 INR, 5 employers, tenure years 1-4, legs cycling through all three states, some overdue only in an EARLIER month. */
const ROWS: PayrollDto[] = Array.from({ length: 24 }, (_, i) => {
  const year = 1 + (i % 4);
  const currentE = L[i % 3];
  const currentC = L[(i + 1) % 3];
  // every 5th payroll has an older overdue month under a Paid current month
  const months = [month("2026-12-01", currentE, currentC), month("2026-11-01", i % 5 === 0 ? "overdue" : "paid", "paid")];
  return {
    id: `p${i}`, status: "active", employerId: `e${i % 5}`, employerName: `Company ${String.fromCharCode(69 - (i % 5))}`, employerEmail: "e@x.example",
    candidateId: `c${i}`, candidateName: `Candidate ${String(i).padStart(2, "0")}`, candidateEmail: `c${i}@x.example`,
    currency: i % 3 === 0 ? "USD" : "INR", annualCtcMinor: 1_000_000 + i * 10_000, feeBps: 1000 + (i % 4) * 250,
    timesheetDay: 5, employerTransferDay: 6, candidatePayoutDay: 10, startDate: `2025-${String(1 + (i % 12)).padStart(2, "0")}-01`,
    deactivatedAt: null, deactivatedReason: null, createdAt: "2026-01-01",
    breakdown: { salaryMinor: 1, feeMinor: 1, totalMinor: 2 },
    tenure: { year, monthIndex: 1 + (i % 12), completedInYear: i % 12, totalMonths: (year - 1) * 12 + 1 + (i % 12) },
    lastSalaryPaid: i % 2 ? { month: "2026-11-01", amountMinor: 5_000, paidOn: i % 4 === 1 ? "2026-11-10" : null } : null,
    months,
  };
});

test("a leg with any overdue month is Overdue and names the oldest one; else the current month", () => {
  const p0 = ROWS[0]; // i % 5 === 0: older employer month overdue, current month paid
  const v = legView(p0, TODAY, "employer");
  assert.equal(v?.status, "overdue");
  assert.equal(v?.month.month, "2026-11-01");
  assert.equal(v?.overdue, true);
  const p1 = ROWS[1];
  assert.equal(legView(p1, TODAY, "employer")?.overdue, false);
  assert.equal(legView(p1, TODAY, "employer")?.month.month, "2026-12-01");
  assert.equal(legView({ ...p1, months: [] }, TODAY, "employer"), null);
});

test("filtering Overdue gives the tile's count, for both legs", () => {
  const tiles = payrollInsightNumbers({ active: ROWS, past: [] });
  assert.ok(tiles.employerOverdue > 1);
  assert.equal(filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, employerLeg: "overdue" }, TODAY).length, tiles.employerOverdue);
  assert.equal(filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, candidateLeg: "overdue" }, TODAY).length, tiles.candidateOverdue);
});

test("currency, tenure and employer filters; mixed currencies stay apart", () => {
  const usd = filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, currency: "USD" }, TODAY);
  assert.equal(usd.length, 8);
  assert.ok(usd.every((p) => p.currency === "USD"));
  assert.equal(filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, currency: "INR" }, TODAY).length, 16);
  const y3 = filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, tenure: "3+" }, TODAY);
  assert.equal(y3.length, ROWS.filter((p) => p.tenure.year >= 3).length);
  assert.ok(y3.every((p) => tenureBucket(p) === "3+"));
  const e2 = filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, employerId: "e2" }, TODAY);
  assert.ok(e2.length >= 4 && e2.every((p) => p.employerId === "e2"));
});

test("facets count each option with the OTHER filters applied", () => {
  const f = { ...NO_PAYROLL_FILTERS, currency: "USD" as const, employerLeg: "overdue" as const };
  const facets = payrollFacets(ROWS, f, TODAY);
  // currency row ignores the currency filter itself but keeps the leg filter
  const legOnly = filterPayrolls(ROWS, { ...NO_PAYROLL_FILTERS, employerLeg: "overdue" }, TODAY);
  assert.equal(facets.currency.all, legOnly.length);
  assert.equal(facets.currency.USD, legOnly.filter((p) => p.currency === "USD").length);
  assert.equal(facets.currency.INR, legOnly.filter((p) => p.currency === "INR").length);
  assert.equal(facets.currency.USD + facets.currency.INR, facets.currency.all);
  // a row of pills closes to its "All"
  const open = payrollFacets(ROWS, NO_PAYROLL_FILTERS, TODAY);
  assert.equal(open.tenure["1"] + open.tenure["2"] + open.tenure["3+"], 24);
  assert.equal(open.employerLeg.paid + open.employerLeg.pending + open.employerLeg.overdue, 24);
  assert.equal(open.employerLeg.all, 24);
});

test("employers present, by name", () => {
  const list = payrollEmployers(ROWS);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map((e) => e.name), [...list.map((e) => e.name)].sort());
});

test("sort: CTC runs currency first then amount; legs rank Overdue > Pending > Paid; default is worst leg then employer", () => {
  const v = payrollSortValues(TODAY);
  const byCtc = sortRows(ROWS, [{ key: "ctc", dir: "asc" }], (r, k) => v[k as keyof typeof v](r));
  const firstUsd = byCtc.findIndex((p) => p.currency === "USD");
  assert.ok(byCtc.slice(0, firstUsd).every((p) => p.currency === "INR") && byCtc.slice(firstUsd).every((p) => p.currency === "USD"));
  const inr = byCtc.slice(0, firstUsd).map((p) => p.annualCtcMinor);
  assert.deepEqual(inr, [...inr].sort((a, b) => a - b));

  const sorted = sortRows(ROWS, DEFAULT_SORT.active as unknown as SortKey[], (r, k) => v[k as keyof typeof v](r));
  const ranks = sorted.map((p) => v.employerLeg(p) as number);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => b - a));
  assert.equal(v.employerLeg(sorted[0]), 3);
  // inside one rank, employer names ascend
  const top = sorted.filter((p) => v.employerLeg(p) === 3).map((p) => p.employerName.toLowerCase());
  assert.deepEqual(top, [...top].sort());

  const past = ROWS.map((p, i) => ({ ...p, deactivatedAt: `2026-0${1 + (i % 9)}-15` }));
  const byEnded = sortRows(past, DEFAULT_SORT.past as unknown as SortKey[], (r, k) => v[k as keyof typeof v](r));
  assert.equal(byEnded[0].deactivatedAt, "2026-09-15");
});

test("sort values: last paid prefers the paid date, tenure is total months, start and fee as given", () => {
  const v = payrollSortValues(TODAY);
  assert.equal(v.lastPaid(ROWS[1]), "2026-11-10");
  assert.equal(v.lastPaid(ROWS[3]), "2026-11-01");
  assert.equal(v.lastPaid(ROWS[0]), null);
  assert.equal(v.tenure(ROWS[5]), ROWS[5].tenure.totalMonths);
  assert.equal(v.fee(ROWS[2]), ROWS[2].feeBps);
  assert.equal(v.start(ROWS[2]), ROWS[2].startDate);
});
