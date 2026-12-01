import assert from "node:assert/strict";
import { test } from "node:test";

import { computeAnalytics, type AnalyticsInput } from "../analytics.ts";
import { computeReceivables } from "../receivables.ts";
import { reportSheets } from "./export-sheets.ts";

const d = (s: string) => new Date(s);
const FT = { fullTimeOffer: { ctc: 600000 } };
const PPO = { fullTimeOffer: { ctc: 600000, baseProposalId: "h1" } };
const INTERN = { monthlyAmount: 10000, duration: "1m" };

function build() {
  const hire = (id: string, employerId: string, internId: string, offerDetails: unknown, hiredAt: string) => ({ id, employerId, internId, projectId: "p1", status: "hired", offerDetails, currency: "INR" as const, createdAt: d("2026-01-10"), hiredAt: d(hiredAt) });
  const input: AnalyticsInput = {
    since: d("2026-01-01"), until: d("2026-07-01"),
    interns: ["a", "b", "c"].map((id) => ({ id, firstName: id.toUpperCase(), lastName: "K", createdAt: d("2026-01-02") })),
    onboarding: [],
    employers: [{ id: "e1", companyName: "Acme", createdAt: d("2025-01-02") }, { id: "e2", companyName: "Beta", createdAt: d("2025-01-02") }],
    projects: [{ id: "p1", employerId: "e1", status: "active", skills: ["React"], city: null, state: "Rajasthan", createdAt: d("2026-01-03") }],
    proposals: [hire("h1", "e1", "a", INTERN, "2026-02-01"), hire("h2", "e1", "a", PPO, "2026-04-01"), hire("h3", "e2", "b", FT, "2026-03-09"), hire("h4", "e2", "c", INTERN, "2026-05-09")],
    interviews: [], employerPayments: [], internPayments: [],
    collegeOf: new Map([["a", { id: "c1", name: "JKLU" }]]),
    billed: new Map([["h1", { minor: 500_000, currency: "INR" }]]),
  };
  const money = computeReceivables(
    {
      since: d("2026-01-01"), until: d("2027-01-01"), employerName: () => "Acme", internName: () => "Asha K", collegeOfIntern: () => "JKLU", scoreOf: () => 7, activationFeeMinor: 249_900,
      proposals: [], employerPayments: [], internPayments: [{ id: "f1", internId: "a", paymentId: "r1", status: "paid", amountMinor: 249_900, currency: "INR", paidAt: d("2026-02-01"), createdAt: null }],
      unpaidProfiles: [], payouts: [{ id: "po1", internId: "a", status: "paid", amountMinor: 1_000_000, currency: "INR", referenceId: "U1", paidAt: d("2026-07-01"), createdAt: null, raw: {} }],
    },
    { receivables: "both", payables: "both" },
  );
  return { a: computeAnalytics(input), money };
}

test("the report workbook has a sheet for each old section, with the same rows and totals as the screen", () => {
  const { a, money } = build();
  const sheets = reportSheets({ periodLabel: "Last 6 months", a, money, cities: { cities: [{ label: "Jaipur", state: "Rajasthan", count: 3 }], withCity: 3 } });
  assert.deepEqual(sheets.map((s) => s.name), [
    "Summary", "Platform growth", "Skills in demand", "Highest paying skills", "Region demand", "Hired interns", "Geographic distribution",
    "Top companies", "Application status", "Conversion funnel", "Receivables", "Payables", "Refunds",
  ]);
  const by = (n: string) => sheets.find((s) => s.name === n)!.rows;
  // Hired interns: header + one row per hire, PPO and college shown.
  assert.deepEqual(by("Hired interns")[0], ["Intern", "College", "Company", "Type", "Status", "Hire date", "Amount billed", "Currency"]);
  assert.equal(by("Hired interns").length, 1 + a.hiredList.length);
  assert.deepEqual(by("Hired interns").slice(1).map((r) => r[3]).sort(), ["Full-time", "Internship", "Internship", "PPO"]);
  // Top companies: internship + full-time = total in every row, and the rows add up to the hires.
  const head = by("Top companies")[0];
  const col = (n: string) => head.indexOf(n);
  const rows = by("Top companies").slice(1);
  for (const r of rows) assert.equal((r[col("Internship hires")] as number) + (r[col("Full-time hires")] as number), r[col("Total hires")]);
  assert.equal(rows.reduce((s, r) => s + (r[col("Total hires")] as number), 0), a.totals.hires);
  // Receivables and payables carry the college and the old columns in the old order.
  assert.deepEqual(by("Receivables")[0].slice(0, 7), ["Date", "Source", "Description", "Candidate", "Company", "Amount", "Status"]);
  assert.ok(by("Receivables")[0].includes("College"));
  assert.equal(by("Receivables").length, 1 + money.receivables.length);
  assert.deepEqual(by("Payables")[0].slice(0, 5), ["Date", "Candidate", "Reference", "Amount", "Status"]);
  assert.equal(by("Receivables")[1][by("Receivables")[0].indexOf("College")], "JKLU");
  // Money in rupees, to two places, as numbers a spreadsheet can add.
  assert.equal(by("Receivables")[1][5], 2499);
});
