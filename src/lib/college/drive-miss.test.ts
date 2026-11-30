import assert from "node:assert/strict";
import test from "node:test";

import { driveMissReason } from "./eligibility.ts";
import { driveMiss } from "./drive-miss.ts";

const s = (over: Record<string, unknown> = {}) => ({
  userId: "u1", collegeId: "c1", status: "verified" as const, leftAt: null, year: 3, branch: "CSE", degree: "B.Tech", cgpa: 8.8, score: 7, semester: null, ...over,
});
const rules = (eligibility: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ collegeId: "c1", eligibility, includeUserIds: [] as string[], excludeUserIds: [] as string[], ...extra });

test("each single failure names its own criterion", () => {
  assert.equal(driveMissReason(s(), rules({ minCgpa: 8.5 })), null);
  assert.equal(driveMissReason(s({ cgpa: 8.49 }), rules({ minCgpa: 8.5 })), "cgpa");
  assert.equal(driveMissReason(s({ cgpa: null }), rules({ minCgpa: 8.5 })), "cgpa");
  assert.equal(driveMissReason(s({ cgpa: null }), rules({ minCgpa: 0 })), null);
  assert.equal(driveMissReason(s({ score: 5 }), rules({ minScore: 6 })), "score");
  assert.equal(driveMissReason(s({ year: 2 }), rules({ years: [3, 4] })), "year");
  assert.equal(driveMissReason(s({ degree: "BCA" }), rules({ degrees: ["B.Tech"] })), "degree");
  assert.equal(driveMissReason(s({ status: "claimed" }), rules({})), "unverified");
  assert.equal(driveMissReason(s({ leftAt: new Date() }), rules({})), "left");
  assert.equal(driveMissReason(s(), rules({}, { excludeUserIds: ["u1"] })), "excluded");
  assert.equal(driveMissReason(s({ collegeId: "other" }), rules({})), "wrong_college");
  assert.equal(driveMissReason(s({ year: 2 }), rules({}, { kind: "full_time" })), "not_final_year");
});

test("compound failures at CGPA 8.8: the first criterion in the fixed order wins", () => {
  // Right CGPA, wrong degree; right CGPA, wrong year; both.
  assert.equal(driveMissReason(s({ degree: "BCA" }), rules({ minCgpa: 8.5, degrees: ["B.Tech"] })), "degree");
  assert.equal(driveMissReason(s({ year: 2 }), rules({ minCgpa: 8.5, years: [3] })), "year");
  assert.equal(driveMissReason(s({ year: 2, degree: "BCA" }), rules({ minCgpa: 8.5, years: [3], degrees: ["B.Tech"] })), "year");
  // CGPA beats score, year and degree.
  assert.equal(driveMissReason(s({ cgpa: 8, score: 5, year: 2, degree: "BCA" }), rules({ minCgpa: 8.5, minScore: 6, years: [3], degrees: ["B.Tech"] })), "cgpa");
  // Unverified beats a failing CGPA and full-time; leaving or being removed beats unverified.
  assert.equal(driveMissReason(s({ status: "claimed", cgpa: 5, year: 2 }), rules({ minCgpa: 8.5 }, { kind: "full_time" })), "unverified");
  assert.equal(driveMissReason(s({ status: "claimed", leftAt: new Date() }), rules({})), "left");
  // Full-time not-ready beats CGPA.
  assert.equal(driveMissReason(s({ year: 2, cgpa: 5 }), rules({ minCgpa: 8.5 }, { kind: "full_time" })), "not_final_year");
  // A hand-include skips the cut-offs but not full-time, and unverified is allowed.
  assert.equal(driveMissReason(s({ cgpa: 5, status: "claimed" }), rules({ minCgpa: 8.5 }, { includeUserIds: ["u1"] })), null);
  assert.equal(driveMissReason(s({ cgpa: 5, year: 2 }), rules({ minCgpa: 8.5 }, { includeUserIds: ["u1"], kind: "full_time" })), "not_final_year");
});

test("the readiness reason reads before the drive's own rules, but after 'waiting for approval'", () => {
  const r = rules({ minCgpa: 8.5 });
  assert.equal(driveMiss(s({ cgpa: 8 }), r, "rejected")?.id, "rejected");
  assert.equal(driveMiss(s({ cgpa: 8 }), r, null)?.id, "cgpa");
  assert.equal(driveMiss(s({ cgpa: 8, status: "claimed" }), r, "rejected")?.id, "unverified");
  // Someone who is in the drive is not a miss, whatever their readiness.
  assert.equal(driveMiss(s(), r, "rejected"), null);
});

test("labels say the number and the cut-off", () => {
  assert.equal(driveMiss(s({ cgpa: 8.2 }), rules({ minCgpa: 8.5 }))?.label, "CGPA 8.2 is below 8.5");
  assert.equal(driveMiss(s({ cgpa: null }), rules({ minCgpa: 7 }))?.label, "No CGPA on file (needs 7)");
  assert.equal(driveMiss(s({ score: null }), rules({ minScore: 6 }))?.label, "No score yet (needs 6)");
  assert.equal(driveMiss(s({ degree: "BCA" }), rules({ degrees: ["B.Tech"] }))?.label, "Degree not chosen");
});
