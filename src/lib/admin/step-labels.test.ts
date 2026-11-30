import assert from "node:assert/strict";
import { test } from "node:test";

import { funnel } from "./dashboard-board-pure.ts";
import { STAGE_FILTER_LABEL, stageOf } from "./master-data-pure.ts";
import { STAGE_LABEL as REPORT_STAGE_LABEL, internStage } from "./reports/interns.ts";

/**
 * Bug 30 Nov 2026: the dashboard, Master data and Reports each name the students' steps, and the same words meant
 * different groups ("AI interviewed" = everyone who got that far on the dashboard, but "no offer yet" in Master data;
 * "Applied" = applied for the AI interview on the dashboard, but "has an offer" in Reports). The rule: one group, one
 * name on every screen, and the counts tie together.
 */

const strip = (s: string) => s.replace(/^Furthest step: /, "").toLowerCase();

test("Master data and Reports use the same words for the same furthest step", () => {
  assert.equal(strip(STAGE_FILTER_LABEL.interviewed), REPORT_STAGE_LABEL.interviewed.toLowerCase());
  assert.equal(strip(STAGE_FILTER_LABEL.offer), REPORT_STAGE_LABEL.in_pipeline.toLowerCase());
  assert.equal(strip(STAGE_FILTER_LABEL.hired), REPORT_STAGE_LABEL.hired.toLowerCase());
  // Neither calls a furthest step plain "AI interviewed" or "Applied": those are the dashboard's journey stops.
  for (const label of [...Object.values(STAGE_FILTER_LABEL).map(strip), ...Object.values(REPORT_STAGE_LABEL).map((l) => l.toLowerCase())]) {
    assert.notEqual(label, "ai interviewed");
    assert.ok(!label.startsWith("applied"), label);
  }
});

test("the dashboard's AI interviewed stop ties to Master data's furthest steps", () => {
  // Realistic mix: offers only reach interviewed students; one hire; one interviewed with no offer; two before it.
  type S = { id: string; profile: boolean; applied: boolean; done: boolean; offers: number; hired: boolean };
  const students: S[] = [
    { id: "a", profile: false, applied: false, done: false, offers: 0, hired: false },
    { id: "b", profile: true, applied: true, done: false, offers: 0, hired: false },
    { id: "c", profile: true, applied: true, done: true, offers: 0, hired: false },
    { id: "d", profile: true, applied: true, done: true, offers: 2, hired: false },
    { id: "e", profile: true, applied: true, done: true, offers: 1, hired: false },
    { id: "f", profile: true, applied: true, done: true, offers: 3, hired: true },
  ];
  const ids = (f: (s: S) => boolean) => students.filter(f).map((s) => s.id);
  const path = funnel([ids(() => true), ids((s) => s.profile), ids((s) => s.applied), ids((s) => s.done), ids((s) => s.hired)]);
  const stage = (s: S) => stageOf({ hired: s.hired, offers: s.offers, aiStatus: s.done ? "completed" : s.applied ? "applied" : "not_applied", profileComplete: s.profile });
  const count = (k: string) => students.filter((s) => stage(s) === k).length;

  // Still at "AI interviewed" (not hired yet) = no offer yet + has an offer, not hired.
  assert.equal(path[3].waiting.length, count("interviewed") + count("offer"));
  assert.equal(path[3].waiting.length, 3);
  // Reached "AI interviewed" = those two + hired.
  assert.equal(path[3].reached.length, count("interviewed") + count("offer") + count("hired"));
  // Reports' furthest step agrees with Master data's on the same students.
  const report = (s: S) => internStage({ profileStarted: true, profileComplete: s.profile, feePaid: s.applied, scored: s.done, applied: s.offers > 0, hired: s.hired });
  assert.equal(students.filter((s) => report(s) === "interviewed").length, count("interviewed"));
  assert.equal(students.filter((s) => report(s) === "in_pipeline").length, count("offer"));
});
