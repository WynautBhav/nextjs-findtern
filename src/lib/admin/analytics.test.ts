import assert from "node:assert/strict";
import { test } from "node:test";

import { computeAnalytics, filterCompanies, filterHires, isHire, type AnalyticsInput } from "./analytics.ts";

const d = (s: string) => new Date(s);

test("rates, funnel and per-currency revenue from a small dataset", () => {
  const input: AnalyticsInput = {
    since: d("2026-01-01"),
    until: d("2026-04-01"),
    interns: [
      { id: "i1", firstName: "Asha", lastName: "K", createdAt: d("2026-01-05") },
      { id: "i2", firstName: "Ravi", lastName: "M", createdAt: d("2026-02-05") },
    ],
    onboarding: [
      { userId: "i1", createdAt: d("2026-01-05"), complete: true, feePaid: true, score: 7 },
      { userId: "i2", createdAt: d("2026-02-05"), complete: false, feePaid: false, score: null },
    ],
    employers: [{ id: "e1", companyName: "Acme", createdAt: d("2026-01-02") }],
    projects: [{ id: "p1", employerId: "e1", status: "active", skills: ["React", "Node"], city: "Jaipur", state: "Rajasthan", createdAt: d("2026-01-03") }],
    proposals: [
      { id: "x1", employerId: "e1", internId: "i1", projectId: "p1", status: "hired", currency: "USD", offerDetails: { monthlyAmount: 200, duration: "2m" }, createdAt: d("2026-02-01"), hiredAt: d("2026-02-11") },
      { id: "x2", employerId: "e1", internId: "i2", projectId: "p1", status: "sent", currency: "INR", offerDetails: { monthlyAmount: 10000, duration: "1m" }, createdAt: d("2026-03-01"), hiredAt: null },
    ],
    interviews: [{ internId: "i1", employerId: "e1", status: "completed", createdAt: d("2026-01-20") }],
    employerPayments: [{ amountMinor: 40_000, currency: "USD", status: "paid", paidAt: d("2026-02-11"), createdAt: null }],
    internPayments: [{ amountMinor: 249_900, currency: "INR", status: "paid", paidAt: d("2026-01-06"), createdAt: null }],
  };
  const a = computeAnalytics(input);
  assert.equal(a.totals.signups, 2);
  assert.equal(a.totals.hires, 1);
  // The $400 order stays in dollars; it is not ₹40,000 added to the ₹2,499 fee.
  assert.deepEqual(a.totals.revenue, { inr: 249_900, usd: 40_000 });
  assert.equal(a.rates.successRate, 50);
  assert.equal(a.rates.interviewRate, 50);
  assert.equal(a.rates.avgHireTimeDays, 10);
  assert.deepEqual(a.funnel.map((f) => f.value), [2, 1, 1, 1, 2, 1]);
  assert.equal(a.topCompanies[0].hires, 1);
  assert.equal(a.highestPayingSkills[0].avgMonthlyMinor, Math.round((2_000_000 + 1_000_000) / 2));
  assert.equal(a.hiredList[0].internName, "Asha K");
  assert.equal(a.trend.length, 3);
});

test("employer behaviour ratios, company status and hire filters (ADM-15, ADM-16)", () => {
  const input: AnalyticsInput = {
    since: d("2026-01-01"),
    until: d("2026-04-01"),
    interns: [{ id: "i1", firstName: "Asha", lastName: "K", createdAt: d("2026-01-05") }],
    onboarding: [],
    employers: [
      { id: "e1", companyName: "Acme", createdAt: d("2025-01-02") },
      { id: "e2", companyName: "Beta", createdAt: d("2025-01-02") },
      { id: "e3", companyName: "Idle", createdAt: d("2025-01-02") },
      { id: "e4", companyName: "Offers only", createdAt: d("2025-01-02") },
    ],
    projects: [
      { id: "p1", employerId: "e1", status: "active", skills: [], city: null, state: null, createdAt: d("2026-01-03") },
      { id: "p2", employerId: "e2", status: "closed", skills: [], city: null, state: null, createdAt: d("2026-02-03") },
      { id: "p3", employerId: "e2", status: null, skills: [], city: null, state: null, createdAt: d("2026-02-04") },
    ],
    proposals: [
      { id: "x1", employerId: "e4", internId: "i1", projectId: "p1", status: "hired", currency: "INR", offerDetails: { fullTimeOffer: { ctc: 600000 } }, createdAt: d("2026-02-01"), hiredAt: d("2026-02-11") },
      { id: "x2", employerId: "e1", internId: "i1", projectId: "p1", status: "hired", currency: "INR", offerDetails: { monthlyAmount: 10000, duration: "1m" }, createdAt: d("2026-02-01"), hiredAt: d("2026-03-05") },
    ],
    interviews: [],
    employerPayments: [
      { employerId: "e1", amountMinor: 100, currency: "INR", status: "paid", paidAt: d("2026-02-11"), createdAt: null },
      { employerId: "e1", amountMinor: 100, currency: "INR", status: "paid", paidAt: d("2026-03-11"), createdAt: null },
      { employerId: "e2", amountMinor: 100, currency: "INR", status: "paid", paidAt: d("2026-03-11"), createdAt: null },
      { employerId: "test-employer", amountMinor: 100, currency: "INR", status: "paid", paidAt: d("2026-03-11"), createdAt: null },
      { employerId: "test-employer", amountMinor: 100, currency: "INR", status: "paid", paidAt: d("2026-03-12"), createdAt: null },
    ],
    internPayments: [],
  };
  const a = computeAnalytics(input);
  assert.equal(a.totals.activeEmployers, 3); // e1, e2 (projects), e4 (offer)
  assert.equal(a.totals.repeatEmployers, 1); // e1 only; test employers never count
  assert.equal(a.rates.activeEmployerRate, 75);
  assert.equal(a.rates.repeatEmployerRate, 33.3);
  assert.equal(a.totals.activeProjects, 2); // "active" and blank status
  assert.equal(a.rates.activeProjectRate, 66.7);
  assert.deepEqual(
    a.topCompanies.map((c) => [c.name, c.status]),
    [
      ["Acme", "active"],
      ["Offers only", "inactive"],
      ["Beta", "active"],
    ],
  );

  assert.deepEqual(filterHires(a.hiredList, { type: "full-time", from: "", to: "", q: "", college: "" }).map((h) => h.companyName), ["Offers only"]);
  assert.deepEqual(filterHires(a.hiredList, { type: "", from: "2026-03-01", to: "2026-03-31", q: "", college: "" }).map((h) => h.companyName), ["Acme"]);
  assert.equal(filterHires(a.hiredList, { type: "", from: "", to: "", q: "acme", college: "" }).length, 1);
});

test("application status buckets follow legacy's seven groups, all time, largest first", () => {
  const p = (id: string, status: string, offerDetails: unknown = {}) => ({
    id, employerId: "e1", internId: "i" + id, projectId: "p1", status, offerDetails, currency: "INR" as const, createdAt: d("2024-05-01"), hiredAt: null,
  });
  const input: AnalyticsInput = {
    since: d("2026-01-01"),
    until: d("2026-04-01"),
    interns: [],
    onboarding: [],
    employers: [{ id: "e1", companyName: "Acme", createdAt: d("2025-01-02") }],
    projects: [],
    // Created long before the range: legacy counted every proposal ever, whatever the period.
    proposals: [
      p("1", "hired", { monthlyAmount: 100, duration: "1m" }),
      p("2", "accepted", { monthlyAmount: 100, duration: "1m" }),
      p("3", "hired", { fullTimeOffer: { ctc: 600000 } }),
      p("4", "sent"),
      p("5", "draft"),
      p("6", "mystery"),
      p("7", "interview_scheduled"),
      p("8", "interviewed"),
      p("9", "under_review"),
      p("10", "reviewing"),
      p("11", "rejected"),
      p("12", "expired"),
      p("13", ""),
    ],
    interviews: [],
    employerPayments: [],
    internPayments: [],
  };
  const a = computeAnalytics(input);
  assert.deepEqual(a.applicationStatus, [
    { name: "Sent", value: 2 },
    { name: "Under Review", value: 2 },
    { name: "Interviewed", value: 2 },
    // Only a paid hire is Hired (lib/hire-status, as on every other screen); an accepted, unpaid offer is apart.
    { name: "Hired (Internship)", value: 1 },
    { name: "Hired (Full-time)", value: 1 },
    { name: "Accepted, not paid", value: 1 },
    { name: "Rejected", value: 1 },
    { name: "Expired", value: 1 },
  ]);
});

test("the monthly trend also counts new interns and new companies (legacy growth chart)", () => {
  const input: AnalyticsInput = {
    since: d("2026-01-01"),
    until: d("2026-03-01"),
    interns: [],
    onboarding: [
      { userId: "a", createdAt: d("2026-01-05"), complete: true, feePaid: false, score: null },
      { userId: "b", createdAt: d("2026-01-25"), complete: false, feePaid: false, score: null },
      { userId: "c", createdAt: d("2026-02-02"), complete: false, feePaid: false, score: null },
      { userId: "old", createdAt: d("2025-12-31"), complete: false, feePaid: false, score: null },
    ],
    employers: [
      { id: "e1", companyName: "Acme", createdAt: d("2026-02-10") },
      { id: "e2", companyName: "Beta", createdAt: d("2025-06-10") },
    ],
    projects: [],
    proposals: [],
    interviews: [],
    employerPayments: [],
    internPayments: [],
  };
  const a = computeAnalytics(input);
  assert.deepEqual(a.trend.map((t) => [t.interns, t.companies]), [[2, 0], [1, 1]]);
});

test("cities: top rows plus an Others row, shares of everyone who gave a city", () => {
  const a = computeAnalytics({
    since: null, until: null, interns: [], onboarding: [], employers: [], projects: [], proposals: [], interviews: [], employerPayments: [], internPayments: [],
    cities: [{ city: "Jaipur", count: 6 }, { city: "Delhi", count: 3 }],
    citiesTotal: 10,
  });
  assert.deepEqual(a.cities, [
    { city: "Jaipur", count: 6, percentage: 60 },
    { city: "Delhi", count: 3, percentage: 30 },
    { city: "Others", count: 1, percentage: 10 },
  ]);
  const none = computeAnalytics({ since: null, until: null, interns: [], onboarding: [], employers: [], projects: [], proposals: [], interviews: [], employerPayments: [], internPayments: [] });
  assert.deepEqual(none.cities, []);
});

test("filterCompanies: status chip and name search together", () => {
  const list = [
    { name: "Acme Labs", status: "active" as const },
    { name: "Acme Idle", status: "inactive" as const },
    { name: "Beta", status: "active" as const },
  ];
  assert.deepEqual(filterCompanies(list, { status: "active", q: "acme" }).map((c) => c.name), ["Acme Labs"]);
  assert.deepEqual(filterCompanies(list, { status: "", q: "  BETA " }).map((c) => c.name), ["Beta"]);
  assert.equal(filterCompanies(list, { status: "", q: "" }).length, 3);
});

test("drafts are not offers sent: they leave the totals, rates, trend, company counts and status groups; sent ones are unchanged", () => {
  const mk = (status: string, id: string, intern: string) => ({ id, employerId: "e1", internId: intern, projectId: "p1", status, currency: "INR", offerDetails: { monthlyAmount: 100, duration: "1m" }, createdAt: d("2026-02-01"), hiredAt: null });
  const base = {
    since: d("2026-01-01"),
    until: d("2026-04-01"),
    interns: [],
    onboarding: [{ userId: "i1", createdAt: d("2026-01-05"), complete: true, feePaid: false, score: null }],
    employers: [{ id: "e1", companyName: "Acme", createdAt: d("2025-01-02") }],
    projects: [],
    interviews: [],
    employerPayments: [],
    internPayments: [],
  };
  const sentOnly = computeAnalytics({ ...base, proposals: [mk("sent", "a", "i1"), mk("rejected", "b", "i2")] });
  assert.equal(sentOnly.totals.proposals, 2);
  assert.deepEqual(sentOnly.applicationStatus, [{ name: "Sent", value: 1 }, { name: "Rejected", value: 1 }]);
  const withDrafts = computeAnalytics({ ...base, proposals: [mk("sent", "a", "i1"), mk("rejected", "b", "i2"), mk("draft", "c", "i3"), mk(" Draft ", "d", "i4")] });
  assert.equal(withDrafts.totals.proposals, 2);
  assert.equal(withDrafts.rates.avgAppsPerUser, sentOnly.rates.avgAppsPerUser);
  assert.deepEqual(withDrafts.applicationStatus, sentOnly.applicationStatus);
  assert.equal(withDrafts.trend[1].proposals, 2);
  assert.equal(withDrafts.topCompanies[0].proposals, 2);
  assert.equal(withDrafts.topInterns.length, 2);
});

test("projects per company uses the range on both sides; with every project inside the range it is the same as before", () => {
  const proj = (id: string, createdAt: Date) => ({ id, employerId: "e1", status: "active", skills: [], city: null, state: null, createdAt });
  const base = {
    since: d("2026-02-01"),
    until: d("2026-03-01"),
    interns: [],
    onboarding: [],
    employers: [
      { id: "e1", companyName: "Acme", createdAt: d("2026-02-02") },
      { id: "e2", companyName: "Beta", createdAt: d("2026-02-10") },
    ],
    proposals: [],
    interviews: [],
    employerPayments: [],
    internPayments: [],
  };
  assert.equal(computeAnalytics({ ...base, projects: [proj("a", d("2026-02-03")), proj("b", d("2026-02-04")), proj("c", d("2026-02-05"))] }).rates.projectsPerCompany, 1.5);
  assert.equal(computeAnalytics({ ...base, projects: [proj("a", d("2026-02-03")), proj("b", d("2025-11-04")), proj("c", d("2025-12-05"))] }).rates.projectsPerCompany, 0.5);
});

test("a hire is a hire date or hired/completed, never a bare accepted offer; a lapsed offer is not pending", () => {
  assert.equal(isHire({ status: "accepted", hiredAt: null }), false);
  assert.equal(isHire({ status: "hired", hiredAt: null }), true);
  assert.equal(isHire({ status: "completed", hiredAt: null }), true);
  assert.equal(isHire({ status: "accepted", hiredAt: d("2026-02-02") }), true);

  const row = (id: string, internId: string, status: string, startDate: string, hiredAt: Date | null = null) => ({
    id, employerId: "e1", internId, projectId: "p1", status, currency: "INR" as string | null, offerDetails: { monthlyAmount: 100, duration: "1m", startDate }, createdAt: d("2026-02-01"), hiredAt,
  });
  const a = computeAnalytics({
    since: d("2026-01-01"),
    until: d("2026-04-01"),
    interns: [],
    onboarding: [],
    employers: [{ id: "e1", companyName: "Acme", createdAt: d("2025-01-02") }],
    projects: [],
    proposals: [
      row("a", "i1", "accepted", "2099-01-01"), // unpaid: not a hire
      row("b", "i2", "completed", "2026-02-01", d("2026-02-10")),
      row("c", "i3", "sent", "2099-01-01"), // still open: pending
      row("d", "i4", "sent", "2000-01-01"), // start day passed: lapsed, not pending
    ],
    interviews: [],
    employerPayments: [],
    internPayments: [],
  });
  assert.equal(a.totals.hires, 1);
  assert.equal(a.totals.pendingProposals, 1);
  assert.deepEqual(a.topInterns.map((i) => [i.id, i.status]).sort(), [["i1", "applied"], ["i2", "placed"], ["i3", "applied"], ["i4", "applied"]]);
});

test("signups are interns whose account was made in the range (as Overview's New interns), and complete uses the admin rule", () => {
  const input: AnalyticsInput = {
    since: d("2026-03-01"),
    until: d("2026-04-01"),
    interns: [
      { id: "old", firstName: "A", lastName: "B", createdAt: d("2026-01-05") }, // account before the range
      { id: "new", firstName: "C", lastName: "D", createdAt: d("2026-03-05") },
    ],
    onboarding: [
      { userId: "old", createdAt: d("2026-03-10"), complete: true, feePaid: true, score: null }, // profile row touched in range
      { userId: "new", createdAt: d("2026-03-06"), complete: false, feePaid: false, score: null },
    ],
    employers: [], projects: [], proposals: [], interviews: [], employerPayments: [], internPayments: [],
  };
  const a = computeAnalytics(input);
  assert.equal(a.totals.signups, 1);
  assert.equal(a.funnel[1].value, 0); // "new" has not finished the profile
});

test("revenue counts a refunded or partly refunded order gross, as Collected does everywhere else", () => {
  const input: AnalyticsInput = {
    since: d("2026-01-01"), until: d("2026-04-01"), interns: [], onboarding: [], employers: [], projects: [], proposals: [], interviews: [],
    employerPayments: [
      { amountMinor: 100_000, currency: "INR", status: "paid", paidAt: d("2026-02-01"), createdAt: null },
      { amountMinor: 50_000, currency: "INR", status: "partially_refunded", paidAt: d("2026-02-02"), createdAt: null },
      { amountMinor: 20_000, currency: "INR", status: "refunded", paidAt: d("2026-02-03"), createdAt: null },
      { amountMinor: 9_000, currency: "INR", status: "failed", paidAt: null, createdAt: d("2026-02-04") },
    ],
    internPayments: [],
  };
  assert.deepEqual(computeAnalytics(input).totals.revenue, { inr: 170_000, usd: 0 });
});

// Hire types and the Top Companies split (Reports > Companies, Interns > Hired interns).
const FT = { fullTimeOffer: { ctc: 600000 } };
const PPO = { fullTimeOffer: { ctc: 600000, baseProposalId: "x-intern" } };
const INTERN = { monthlyAmount: 10000, duration: "1m" };
function hireInput(extra: Partial<AnalyticsInput> = {}): AnalyticsInput {
  const hire = (id: string, employerId: string, internId: string, offerDetails: unknown, hiredAt: string, status = "hired") => ({
    id, employerId, internId, projectId: "p1", status, offerDetails, currency: "INR" as const, createdAt: d("2026-01-10"), hiredAt: d(hiredAt),
  });
  return {
    since: d("2026-01-01"),
    until: d("2026-07-01"),
    interns: ["a", "b", "c", "d", "e"].map((id) => ({ id, firstName: id.toUpperCase(), lastName: "Kumar", createdAt: d("2026-01-02") })),
    onboarding: [],
    employers: [
      { id: "e1", companyName: "Acme", createdAt: d("2025-01-02") },
      { id: "e2", companyName: "Beta", createdAt: d("2025-01-02") },
      { id: "e3", companyName: "Gamma", createdAt: d("2026-02-02") },
    ],
    projects: [{ id: "p1", employerId: "e1", status: "active", skills: [], city: null, state: null, createdAt: d("2026-01-03") }],
    proposals: [
      hire("h1", "e1", "a", INTERN, "2026-02-01"),
      hire("h2", "e1", "b", INTERN, "2026-02-05", "completed"),
      hire("h3", "e1", "c", FT, "2026-03-01"),
      hire("h4", "e1", "a", PPO, "2026-04-01"), // a: intern first, then a PPO
      hire("h5", "e2", "d", FT, "2026-03-09"),
      hire("h6", "e2", "e", INTERN, "2026-05-09"),
      { id: "s1", employerId: "e2", internId: "c", projectId: "p1", status: "accepted", offerDetails: FT, currency: "INR", createdAt: d("2026-02-02"), hiredAt: null }, // not a hire
    ],
    interviews: [],
    employerPayments: [],
    internPayments: [],
    ...extra,
  };
}

test("hire types: internship, full-time and PPO; internship + full-time add up to total hires (PPO counts as full-time)", () => {
  const a = computeAnalytics(hireInput());
  assert.deepEqual(a.hiredList.map((h) => [h.proposalId, h.type]).sort(), [
    ["h1", "internship"], ["h2", "internship"], ["h3", "full-time"], ["h4", "ppo"], ["h5", "full-time"], ["h6", "internship"],
  ]);
  assert.equal(a.totals.hires, 6);
  assert.equal(a.totals.internshipHires, 3);
  assert.equal(a.totals.fullTimeHires, 3); // h3, h5 and the PPO h4
  assert.equal(a.totals.ppoHires, 1);
  assert.equal(a.totals.internshipHires + a.totals.fullTimeHires, a.totals.hires);
  // Every company row adds up the same way, and the rows add up to the platform total.
  for (const c of a.topCompanies) assert.equal(c.internshipHires + c.fullTimeHires, c.hires, c.name);
  assert.deepEqual(a.topCompanies.map((c) => [c.name, c.internshipHires, c.fullTimeHires, c.hires]), [["Acme", 2, 2, 4], ["Beta", 1, 1, 2]]);
  assert.equal(a.topCompanies.reduce((s, c) => s + c.hires, 0), a.totals.hires);
  assert.equal(a.totals.totalCompanies, 3);
  assert.equal(a.totals.companies, 1); // only Gamma joined in the range
});

test("the hired list carries status, college and amount billed, and filters by type, college, date and search", () => {
  const a = computeAnalytics(
    hireInput({
      collegeOf: new Map([["a", { id: "c1", name: "JKLU" }], ["b", { id: "c1", name: "JKLU" }], ["d", { id: "c2", name: "Poornima" }]]),
      billed: new Map([["h1", { minor: 5_000_00, currency: "INR" }], ["h3", { minor: 900_00, currency: "USD" }]]),
    }),
  );
  const row = (id: string) => a.hiredList.find((h) => h.proposalId === id)!;
  assert.deepEqual([row("h1").collegeName, row("h1").billed, row("h1").status], ["JKLU", { minor: 500_000, currency: "INR" }, "hired"]);
  assert.equal(row("h2").status, "completed");
  assert.deepEqual([row("h3").collegeName, row("h3").billed], [null, { minor: 90_000, currency: "USD" }]); // not in a college
  assert.equal(row("h2").billed, null); // nothing recorded
  const f = (patch: Partial<Parameters<typeof filterHires>[1]>) => filterHires(a.hiredList, { type: "", from: "", to: "", q: "", college: "", ...patch }).map((h) => h.proposalId).sort();
  assert.deepEqual(f({ type: "internship" }), ["h1", "h2", "h6"]);
  assert.deepEqual(f({ type: "full-time" }), ["h3", "h4", "h5"]); // PPO is full-time
  assert.deepEqual(f({ type: "ppo" }), ["h4"]);
  assert.deepEqual(f({ college: "c1" }), ["h1", "h2", "h4"]);
  assert.deepEqual(f({ college: "c1", type: "internship" }), ["h1", "h2"]);
  assert.deepEqual(f({ q: "beta" }), ["h5", "h6"]);
  assert.deepEqual(f({ from: "2026-03-01", to: "2026-03-31" }), ["h3", "h5"]);
});

test("the hire date filter reads the India day: 01:30 IST on 5 March is 4 March in UTC but is 5 March here", () => {
  const a = computeAnalytics(hireInput({ proposals: [{ id: "n", employerId: "e1", internId: "a", projectId: "p1", status: "hired", offerDetails: INTERN, currency: "INR", createdAt: d("2026-01-10"), hiredAt: d("2026-03-04T20:00:00Z") }] }));
  const on = (from: string, to: string) => filterHires(a.hiredList, { type: "", from, to, q: "", college: "" }).length;
  assert.equal(on("2026-03-05", "2026-03-05"), 1);
  assert.equal(on("2026-03-04", "2026-03-04"), 0);
});

test("analytics revenue keeps rupees and dollars apart, by who paid, and never adds them", () => {
  const input = {
    ...hireInput({}),
    employerPayments: [
      { amountMinor: 100_000, currency: "INR", status: "paid", paidAt: d("2026-02-01"), createdAt: null },
      { amountMinor: 3_000, currency: "USD", status: "paid", paidAt: d("2026-02-02"), createdAt: null },
    ],
    internPayments: [{ amountMinor: 249_900, currency: "INR", status: "paid", paidAt: d("2026-02-03"), createdAt: null }],
    collegeBatches: [{ amountMinor: 800_000, status: "paid", paidAt: d("2026-02-04"), createdAt: null }],
  } as never;
  const t = computeAnalytics(input).totals;
  assert.deepEqual(t.revenueEmployers, { inr: 100_000, usd: 3_000 });
  assert.deepEqual(t.revenueInterns, { inr: 249_900, usd: 0 });
  assert.deepEqual(t.revenueColleges, { inr: 800_000, usd: 0 });
  assert.deepEqual(t.revenue, { inr: 1_149_900, usd: 3_000 });
});
