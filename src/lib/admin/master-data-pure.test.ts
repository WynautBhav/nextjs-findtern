import assert from "node:assert/strict";
import { test } from "node:test";

import { NO_FOLLOW_UP, historyText, callChangeError, callsByTarget, callsOf, followUpOf, followUpText, statusOf, type CallMark, type FollowUp } from "./follow-ups.ts";
import {
  EMPLOYER_FILTERS,
  COLLEGE_COLUMNS,
  COLLEGE_KPIS,
  COLLEGE_FILTERS,
  EMPLOYER_COLUMNS,
  KPIS,
  NO_MEETS,
  NO_NUDGES,
  NO_OFFERS,
  STUDENT_COLUMNS,
  VIEWS,
  STUDENT_FILTERS,
  applyFilters,
  countWhere,
  collegePlacement,
  meetTally,
  nudgeEmail,
  nudgeOutcome,
  nudgeTallies,
  nudgeTotal,
  offerTally,
  rowsCsv,
  searchText,
  sortRows,
  stageOf,
  type EmployerRow,
  type StudentRow,
} from "./master-data-pure.ts";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const mark = (d: number, note: string | null = null): CallMark => ({ at: daysAgo(d), by: "Priya", note });
const fu = (p: Partial<FollowUp> = {}): FollowUp => ({ ...NO_FOLLOW_UP, ...p });

test("nudges: TPO and Findtern add up to one Nudge number per target, latest date wins", () => {
  const m = nudgeTallies([
    { targetId: "a", source: "tpo", n: 3, last: "2026-11-20T00:00:00Z" },
    { targetId: "a", source: "findtern", n: 1, last: "2026-11-25T00:00:00Z" },
    { targetId: "b", source: "findtern", n: 2, last: null },
  ]);
  assert.deepEqual(m.get("a"), { tpo: 3, findtern: 1, last: "2026-11-25T00:00:00.000Z" });
  assert.equal(nudgeTotal(m.get("a")!), 4);
  assert.equal(nudgeTotal(NO_NUDGES), 0);
  for (const cols of [STUDENT_COLUMNS, EMPLOYER_COLUMNS] as const) {
    const labels = (cols as { key: string; label: string }[]).map((c) => c.label);
    assert.ok(labels.includes("Nudge number") && labels.includes("Last nudge"));
  }
  const colLabels = COLLEGE_COLUMNS.map((c) => c.label);
  assert.ok(colLabels.includes("TPO nudges") && colLabels.includes("Last TPO nudge"));
});

test("nudge result says truthfully what happened", () => {
  assert.equal(nudgeOutcome({ inApp: true, emailed: true, emailFailed: false }), "Nudge sent: in-app and email.");
  assert.equal(nudgeOutcome({ inApp: true, emailed: false, emailFailed: true }), "In-app sent; the email failed.");
  assert.equal(nudgeOutcome({ inApp: true, emailed: false, emailFailed: false }), "In-app sent; no email went out (mail is off or there is no address).");
  assert.equal(nudgeOutcome({ inApp: false, emailed: false, emailFailed: false }), "Not sent. Try again.");
});

test("nudge email: the admin's title and message, a greeting, and the dashboard button only with a link", () => {
  const e = nudgeEmail({ name: "Asha", title: "Finish your profile", message: "Two steps left.\n\nIt takes 5 minutes.", url: "https://findtern.vercel.app/intern/dashboard" });
  const { template, ...content } = e;
  assert.equal(template?.key, "adminNudge");
  assert.deepEqual(content, { subject: "Finish your profile | Findtern", heading: "Finish your profile", greeting: "Hi Asha,", lines: ["Two steps left.", "It takes 5 minutes."], cta: { label: "Open your dashboard", url: "https://findtern.vercel.app/intern/dashboard" } });
  const bare = nudgeEmail({ name: "", title: "Hello", message: "One line", url: null });
  assert.equal(bare.greeting, "Hi there,");
  assert.equal(bare.cta, undefined);
});

test("offer and meeting tallies add up to their totals", () => {
  const o = offerTally([
    { bucket: "pending", pay: null, type: "internship" }, { bucket: "accepted", pay: "unpaid", type: "internship" }, { bucket: "accepted", pay: "processing", type: "fulltime" },
    { bucket: "hired", pay: null, type: "fulltime" }, { bucket: "rejected", pay: null, type: "internship" }, { bucket: "expired", pay: null, type: "internship" }, { bucket: "withdrawn", pay: null, type: "fulltime" },
  ]);
  assert.deepEqual(o, { sent: 7, pending: 1, accepted: 2, unpaid: 1, processing: 1, hired: 1, rejected: 1, withdrawn: 1, expired: 1, internship: 4, fullTime: 3 });
  assert.equal(o.internship + o.fullTime, o.sent); // offers by type add up to offers sent
  assert.equal(o.pending + o.accepted + o.hired + o.rejected + o.expired + o.withdrawn, o.sent);
  assert.equal(o.unpaid + o.processing, o.accepted); // payment under way is not unpaid
  const m = meetTally(["sent", "accepted", "completed", "completed", "expired", "withdrawn"]);
  assert.equal(m.sent + m.accepted + m.completed + m.expired + m.withdrawn, m.total);
  assert.equal(m.completed, 2);
  assert.equal("declined" in m, false);
});

test("stage is the furthest step reached", () => {
  assert.equal(stageOf({ hired: true, offers: 1, aiStatus: "completed", profileComplete: true }), "hired");
  assert.equal(stageOf({ hired: false, offers: 1, aiStatus: "not_applied", profileComplete: false }), "offer");
  assert.equal(stageOf({ hired: false, offers: 0, aiStatus: "completed", profileComplete: false }), "interviewed");
  assert.equal(stageOf({ hired: false, offers: 0, aiStatus: "applied", profileComplete: true }), "profile");
  assert.equal(stageOf({ hired: false, offers: 0, aiStatus: "applied", profileComplete: false }), "signup");
});

const student = (id: string, p: Partial<StudentRow> = {}): StudentRow => ({
  id, name: `Student ${id}`, email: `${id}@x.edu`, phone: null, college: null, city: null,
  accountType: null, profileComplete: false, profilePct: 20, aiStatus: "not_applied", score: null, track: null, openToWork: true,
  offers: NO_OFFERS, meetings: NO_MEETS, hired: { internship: false, fullTime: false, ppo: false },
  lastSeenAt: null, activityHidden: false, online: false, createdAt: daysAgo(5), stage: "signup", nudges: NO_NUDGES, followUp: NO_FOLLOW_UP, guarantee: null, guaranteeWhy: null, ...p,
});
const rows = [
  student("a"),
  student("b", { nudges: { tpo: 0, findtern: 1, last: daysAgo(1) } }),
  student("c", { followUp: fu({ call1: mark(3), call2: mark(1) }) }),
  student("d", { followUp: fu({ call1: mark(2) }), accountType: "college", college: "JKLU", hired: { internship: true, fullTime: false, ppo: true }, track: "tech" }),
  student("e", { accountType: "individual", city: "Jaipur", track: "non_tech" }),
];

test("every KPI equals the length of the list its filters open (not 1 of 1)", () => {
  const expect: Record<string, number> = { all: 5, open: 3, call1: 2, call2: 1 };
  assert.equal(KPIS[1].label, "Not called yet");
  for (const k of KPIS) {
    const list = applyFilters(rows, STUDENT_FILTERS, k.filters);
    assert.equal(countWhere(rows, STUDENT_FILTERS, k.filters), list.length, k.key);
    assert.equal(list.length, expect[k.key], k.key);
  }
});

test("student filters: account type, college, hired kinds, tech, city, search", () => {
  const n = (f: Record<string, string>, q = "") => applyFilters(rows, STUDENT_FILTERS, f, q, searchText.students).map((r) => r.id).join("");
  assert.equal(n({ accountType: "unset" }), "abc");
  assert.equal(n({ accountType: "college" }), "d");
  assert.equal(n({ college: "__none" }), "abce");
  assert.equal(n({ hired: "any" }), "d");
  assert.equal(n({ hired: "ppo" }), "d");
  // Full-time includes a PPO (the dashboard and the Pipeline count a PPO as full-time).
  assert.equal(n({ hired: "full_time" }), "d");
  assert.equal(n({ hired: "none" }), "abce");
  assert.equal(n({ track: "unknown" }), "abc");
  assert.equal(n({ city: "Jaipur" }), "e");
  // A nudge is not a follow-up: "Not called yet" is no call, whatever the nudges.
  assert.equal(n({ followUp: "nothing" }), "abe");
  assert.equal(n({ followUp: "call1" }), "cd");
  assert.equal(n({ followUp: "call2" }), "c");
  const fuOpts = STUDENT_FILTERS.find((d) => d.key === "followUp")!.options([]).map((o) => o.label);
  assert.deepEqual(fuOpts, ["Not called yet", "Call 1 done", "Call 2 done"]);
  assert.equal(n({}, "student d@x"), "d");
  assert.equal(n({}, "jaipur"), "e");
  assert.equal(n({ unknownKey: "x", college: "" }), "abcde");
});

test("employer filters: unpaid and open project with no offers", () => {
  const emp = (id: string, p: Partial<EmployerRow>): EmployerRow => ({
    id, company: id, contact: null, email: null, phone: null, city: null, emailVerified: true, fte: "none", active: true, frozen: false,
    pro: "none", viaDrive: false, inDriveNow: false, projectsTotal: 0, projectsOpen: 0, offers: NO_OFFERS, meetings: NO_MEETS,
    lastActiveAt: null, activityHidden: false, createdAt: null, nudges: NO_NUDGES, followUp: NO_FOLLOW_UP, ...p,
  });
  const es = [emp("x", { offers: { ...NO_OFFERS, sent: 2, accepted: 2, unpaid: 1, processing: 1 } }), emp("y", { projectsTotal: 2, projectsOpen: 1 }), emp("z", { frozen: true })];
  const ids = (f: Record<string, string>) => applyFilters(es, EMPLOYER_FILTERS, f).map((r) => r.id).join("");
  assert.equal(ids({ offers: "unpaid" }), "x");
  assert.equal(countWhere(es, EMPLOYER_FILTERS, { offers: "waiting" }), 0);
  assert.equal(ids({ projects: "open-no-offer" }), "y");
  assert.equal(ids({ standing: "frozen" }), "z");
  // Strikes are not part of Master data (owner, 29 Nov).
  assert.ok(!EMPLOYER_FILTERS.find((d) => d.key === "standing")!.options([]).some((o) => /strike/i.test(o.label)));
  assert.ok(!EMPLOYER_COLUMNS.some((c) => c.key === "strikes"));
  assert.ok(!VIEWS.employers.some((v) => v.columns.includes("strikes")));
  assert.equal(ids({ standing: "active" }), "xy");
});

test("CSV has exactly the shown columns, in order, formula-safe", () => {
  const cols = ["name", "email", "followUpNote"].map((k) => STUDENT_COLUMNS.find((c) => c.key === k)!);
  const csv = rowsCsv([student("a", { followUp: fu({ call1: mark(0, "=CALL()") }) })], cols);
  const fuCol = STUDENT_COLUMNS.find((c) => c.key === "followUp")!;
  assert.match(fuCol.text(student("a", { followUp: fu({ call1: mark(0) }) })), /^Call 1 ✓ \d+ \w+ · Call 2 –$/);
  // Offers by type are columns, so they reach the CSV through the same column defs.
  const typed = ["internshipOffers", "fullTimeOffers"].map((k) => STUDENT_COLUMNS.find((c) => c.key === k)!);
  assert.equal(rowsCsv([student("a", { offers: { ...NO_OFFERS, sent: 3, internship: 2, fullTime: 1 } })], typed), '\uFEFF"Internship offers","Full-time offers"\r\n"2","1"\r\n');
  assert.equal(csv, '﻿"Name","Email","Call note"\r\n"Student a","a@x.edu","\'=CALL()"\r\n');
});

test("sort puts missing values last both ways", () => {
  const score = STUDENT_COLUMNS.find((c) => c.key === "score")!;
  const name = STUDENT_COLUMNS[0];
  const rs = [student("a", { score: null }), student("b", { score: 7 }), student("c", { score: 9 })];
  assert.deepEqual(sortRows(rs, score, "desc", name).map((r) => r.id), ["c", "b", "a"]);
  assert.deepEqual(sortRows(rs, score, "asc", name).map((r) => r.id), ["b", "c", "a"]);
});

test("calls: the newest row per call wins, an undo clears it, other statuses are ignored", () => {
  const rows = [
    { targetId: "a", status: "call_1", note: "first", createdAt: "2026-11-01T00:00:00Z", by: "Priya" },
    { targetId: "a", status: "call_1_undone", note: null, createdAt: "2026-11-02T00:00:00Z" },
    { targetId: "a", status: "call_1", note: "again", createdAt: "2026-11-03T00:00:00Z", by: "Ravi" },
    { targetId: "a", status: "escalated", note: "old model", createdAt: "2026-11-04T00:00:00Z" },
    { targetId: "b", status: "call_1", note: null, createdAt: "2026-11-01T00:00:00Z" },
    { targetId: "b", status: "call_2", note: "x", createdAt: "2026-11-02T00:00:00Z" },
    { targetId: "b", status: "call_2_undone", note: null, createdAt: "2026-11-03T00:00:00Z" },
  ];
  const m = callsByTarget(rows);
  assert.deepEqual(m.get("a")?.call1, { at: "2026-11-03T00:00:00.000Z", by: "Ravi", note: "again" });
  assert.equal(m.get("a")?.call2, null);
  assert.ok(m.get("b")?.call1);
  assert.equal(m.get("b")?.call2, null);
  assert.deepEqual(callsOf([]), { call1: null, call2: null });
  assert.equal(statusOf(2, false), "call_2_undone");
});

test("call order: Call 2 only after Call 1; undo only what is set; Call 1 stays while Call 2 is set", () => {
  const none = { call1: false, call2: false };
  const one = { call1: true, call2: false };
  const both = { call1: true, call2: true };
  assert.equal(callChangeError(none, { call: 2, done: true }), "Mark Call 1 first.");
  assert.equal(callChangeError(none, { call: 1, done: true }), null);
  assert.equal(callChangeError(one, { call: 2, done: true }), null);
  assert.equal(callChangeError(none, { call: 1, done: false }), "Call 1 isn't marked.");
  assert.equal(callChangeError(one, { call: 2, done: false }), "Call 2 isn't marked.");
  assert.equal(callChangeError(both, { call: 1, done: false }), "Undo Call 2 first.");
  assert.equal(callChangeError(both, { call: 2, done: false }), null);
  assert.equal(callChangeError(one, { call: 1, done: false }), null);
});

test("follow-up is Call 1 and Call 2 only", () => {
  const calls = { call1: mark(1), call2: null };
  assert.deepEqual(followUpOf(calls), { call1: calls.call1, call2: null });
  assert.deepEqual(followUpOf(undefined), NO_FOLLOW_UP);
  assert.equal(followUpText(followUpOf({ call1: { at: "2026-11-28T10:40:00.000Z", by: null, note: null }, call2: null })), "Call 1 ✓ 28 Nov · Call 2 –");
});

test("history line names the call, the step, the admin and the India time", () => {
  assert.equal(historyText({ status: "call_1", at: "2026-11-28T10:40:00.000Z", by: "Priya" }), "Call 1 marked by Priya 28 Nov, 4:10 PM");
  assert.equal(historyText({ status: "call_2_undone", at: "2026-11-28T10:40:00.000Z", by: null }), "Call 2 undone 28 Nov, 4:10 PM");
});

test("colleges have no follow-ups: no column, card, filter or view uses them", () => {
  assert.ok(!COLLEGE_COLUMNS.some((c) => c.group === "Follow-up" || c.key.startsWith("followUp")));
  assert.ok(!COLLEGE_FILTERS.some((d) => d.key === "followUp"));
  assert.ok(!COLLEGE_KPIS.some((k) => "followUp" in k.filters));
  assert.ok(!VIEWS.colleges.some((v) => v.columns.some((c) => c.startsWith("followUp"))));
  const keys = COLLEGE_COLUMNS.map((c) => c.key);
  for (const k of ["tpoName", "tpoEmail", "tpoCount", "activeDrives", "pastDrives", "internshipOffers", "fullTimeOffers", "placedInternship", "placedFullTime", "placed"]) assert.ok(keys.includes(k), k);
  assert.ok(!keys.includes("drives") && !keys.includes("tpo"));
});

test("college placement: offers by type sum to offers; placed counts distinct students, PPO as full-time", () => {
  const members = [
    { collegeId: "C1", internId: "s1" }, { collegeId: "C1", internId: "s2" }, { collegeId: "C1", internId: "s3" },
    { collegeId: "C2", internId: "s4" },
  ];
  const facts = [
    { internId: "s1", type: "internship" as const, hired: true },
    { internId: "s1", type: "internship" as const, hired: true }, // two hires, one student
    { internId: "s1", type: "fulltime" as const, hired: true }, // a PPO is a full-time offer
    { internId: "s2", type: "fulltime" as const, hired: false },
    { internId: "s2", type: "internship" as const, hired: false },
    { internId: "s4", type: "internship" as const, hired: true },
    { internId: "outsider", type: "internship" as const, hired: true },
  ];
  const m = collegePlacement(members, facts);
  assert.deepEqual(m.get("C1"), { offers: 5, internshipOffers: 3, fullTimeOffers: 2, placed: 1, placedInternship: 1, placedFullTime: 1 });
  assert.deepEqual(m.get("C2"), { offers: 1, internshipOffers: 1, fullTimeOffers: 0, placed: 1, placedInternship: 1, placedFullTime: 0 });
  assert.equal(m.get("C3"), undefined);
  for (const v of m.values()) {
    assert.equal(v.internshipOffers + v.fullTimeOffers, v.offers);
    assert.ok(v.placedInternship <= v.placed && v.placedFullTime <= v.placed);
  }
});

test("college drive filter: active (live or upcoming) vs past", () => {
  const c = (id: string, activeDrives: number, pastDrives: number) => ({ id, activeDrives, pastDrives }) as unknown as import("./master-data-pure.ts").CollegeRow;
  const rs = [c("x", 1, 0), c("y", 0, 2), c("z", 0, 0)];
  const ids = (v: string) => applyFilters(rs, COLLEGE_FILTERS, { drive: v }).map((r) => r.id).join("");
  assert.equal(ids("active"), "x");
  assert.equal(ids("any"), "xy");
  assert.equal(ids("none"), "z");
  assert.equal(countWhere(rs, COLLEGE_FILTERS, COLLEGE_KPIS[1].filters), 1);
});

test("every view opens newest first, and no column is called heat", () => {
  for (const tab of ["students", "employers", "colleges"] as const) {
    assert.deepEqual(VIEWS[tab][0].sort, { key: "createdAt", dir: "desc" }, tab);
    assert.ok(VIEWS[tab].every((v) => !v.columns.includes("heat")), tab);
  }
  assert.ok(!STUDENT_COLUMNS.some((c) => c.key === "heat"));
});

test("Guarantee column says why there is none, the filter splits the same states, and the CSV matches the cell", () => {
  const list = [
    student("g1", { guarantee: "active" }),
    student("g2", { guarantee: "ended", guaranteeWhy: "4 offers missed (3 turned down, 1 let lapse)" }),
    student("g3", { guarantee: "none", guaranteeWhy: "Joined with a college code" }),
    student("g4"),
  ];
  const col = STUDENT_COLUMNS.find((c) => c.key === "guarantee")!;
  assert.deepEqual(list.map((r) => col.text(r)), ["Active", "Ended: 4 offers missed (3 turned down, 1 let lapse)", "None: joined with a college code", "Starts after AI interview"]);
  const ids = (v: string) => applyFilters(list, STUDENT_FILTERS, { guarantee: v }).map((r) => r.id).join(",");
  assert.equal(ids("active"), "g1");
  assert.equal(ids("ended"), "g2");
  assert.equal(ids("none"), "g3");
  assert.equal(ids("unset"), "g4");
  assert.ok(rowsCsv(list, [col]).includes("None: joined with a college code"));
  assert.ok(VIEWS.students.find((v) => v.id === "placement")!.columns.includes("guarantee"));
});

// Owner, 30 Nov 2026: Offers and Meetings filters by status, Hired trimmed to internship / PPO, and a column that says
// whether the student's offers are internship or full-time. Each option is the Pipeline's own bucket (offerTally /
// meetTally), so the filter count is the same student set the Pipeline counts.
test("Offers, Meetings and Hired filters: one option per status, each matching the students who have one", () => {
  const opts = (key: string) => STUDENT_FILTERS.find((d) => d.key === key)!.options([]).map((o) => o.value);
  assert.deepEqual(opts("offers"), ["pending", "accepted", "hired", "rejected", "withdrawn", "expired"]);
  assert.deepEqual(opts("meetings"), ["sent", "accepted", "completed", "expired", "withdrawn"]);
  assert.deepEqual(opts("hired"), ["internship", "full_time"]);
  const list = [
    student("p", { offers: offerTally([{ bucket: "pending", pay: null, type: "internship" }, { bucket: "withdrawn", pay: null, type: "fulltime" }]) }),
    student("h", { offers: offerTally([{ bucket: "hired", pay: null, type: "internship" }]), hired: { internship: true, fullTime: false, ppo: false } }),
    student("x", { offers: offerTally([{ bucket: "hired", pay: null, type: "fulltime" }]), hired: { internship: false, fullTime: false, ppo: true }, meetings: meetTally(["sent", "completed"]) }),
    student("f", { offers: offerTally([{ bucket: "hired", pay: null, type: "fulltime" }]), hired: { internship: false, fullTime: true, ppo: false } }),
    student("n"),
  ];
  const ids = (f: Record<string, string>) => applyFilters(list, STUDENT_FILTERS, f).map((r) => r.id).join(",");
  assert.equal(ids({ offers: "pending" }), "p");
  assert.equal(ids({ offers: "withdrawn" }), "p");
  assert.equal(ids({ offers: "hired" }), "h,x,f");
  assert.equal(ids({ offers: "expired" }), "");
  assert.equal(ids({ meetings: "sent" }), "x");
  assert.equal(ids({ meetings: "completed" }), "x");
  assert.equal(ids({ meetings: "upcoming" }), "", "an unknown value matches nobody");
  assert.equal(ids({ hired: "internship" }), "h");
  assert.equal(ids({ hired: "ppo" }), "x");
  // The menu's full-time option: a direct full-time hire and a PPO both count (bug 30 Nov: PPO alone hid 4 drive hires).
  assert.equal(ids({ hired: "full_time" }), "x,f");
  // The saved "Waiting on payment" view still opens accepted offers.
  assert.equal(VIEWS.students.find((v) => v.id === "money")!.filters.offers, "accepted");
  // The new column: Internship / Full-time / Both from the offers, blank without one.
  const col = STUDENT_COLUMNS.find((c) => c.key === "offerType")!;
  assert.deepEqual(list.map((r) => col.text(r)), ["Both", "Internship", "Full-time", "Full-time", ""]);
});
