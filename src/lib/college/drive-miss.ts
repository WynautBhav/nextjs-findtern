// Why a student is not in a drive, as one line for the officer. Pure, so node:test runs it.
// One reason each, the first that blocks: "not approved" first, then the readiness reasons in the order the drive
// summary lists them (labels.ts HIDDEN_REASONS), then the drive's own rules (eligibility.ts driveMissReason: CGPA, score,
// year, branch, degree). A student failing two things always reads the same, and the parts add up.

import { driveMissReason, readEligibility, type MissReason, type StudentFacts } from "./eligibility.ts";
import { HIDDEN_REASONS } from "./labels.ts";
import type { HiddenReason } from "./student-readiness.ts";

type Drive = Parameters<typeof driveMissReason>[1];

export type DriveMiss = { id: MissReason | HiddenReason; label: string };

const FIXED: Partial<Record<MissReason, string>> = {
  wrong_college: "Not at your college",
  left: "Left your college",
  excluded: "Removed by you",
  unverified: "Waiting for your approval",
  not_final_year: "Not in the final year",
  year: "Year not chosen",
  branch: "Branch not chosen",
  degree: "Degree not chosen",
};

/** Null when the student is in the drive. `hidden` is the student's readiness reason, when the page loaded it. */
export function driveMiss(s: StudentFacts, drive: Drive, hidden?: HiddenReason | null): DriveMiss | null {
  const reason = driveMissReason(s, drive);
  if (reason === null) return null;
  if (reason !== "unverified" && hidden) {
    const h = HIDDEN_REASONS.find((r) => r.id === hidden);
    if (h) return { id: h.id, label: h.label };
  }
  if (reason === "cgpa") {
    const min = readEligibility(drive.eligibility).minCgpa ?? 0;
    return { id: reason, label: s.cgpa === null ? `No CGPA on file (needs ${min})` : `CGPA ${s.cgpa} is below ${min}` };
  }
  if (reason === "score") {
    const min = readEligibility(drive.eligibility).minScore ?? 0;
    return { id: reason, label: s.score === null ? `No score yet (needs ${min})` : `Score ${s.score} is below ${min}` };
  }
  return { id: reason, label: FIXED[reason] ?? reason };
}
