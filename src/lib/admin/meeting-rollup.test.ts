import { test } from "node:test";
import assert from "node:assert/strict";

import { candidateStageCounts, completionRate, meetingsByCandidate, meetingsByCompany } from "./meeting-rollup.ts";
import { CLOSED_REASONS, listMeetings, MEETING_DEFAULT_SORT, MEETING_STAGES, type MeetingRow, type MeetingStage } from "./meeting-stage.ts";
import type { MeetOutcome } from "../college/meet-outcome.ts";

const OUTCOME: Record<MeetingStage, MeetOutcome> = { sent: "waiting", accepted: "booked", completed: "conducted", expired: "not_accepted", withdrawn: "withdrawn" };
let n = 0;
const row = (intern: string, employer: string, stage: MeetingStage, o: Partial<MeetingRow> = {}): MeetingRow => ({
  id: `m${++n}`, kind: "interview", stage, outcome: OUTCOME[stage], internId: intern, candidate: `Student ${intern}`, employerId: employer, company: `Co ${employer}`,
  projectId: null, project: "Backend", track: "internship", campus: false, driveTitle: null, round: 1, status: "scheduled", slots: [], startsAt: null,
  timezone: null, proposedBy: "employer", respondBy: null, meetingLink: null, employerJoinedAt: null, cancelledBy: null, cancelReason: null, notes: null,
  reason: null, feedback: null, proposalId: null, createdAt: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00Z`, updatedAt: null, ...o,
});

// Three students, two companies, every stage, and four kinds of closed meeting.
const rows = [
  row("s1", "e1", "completed"), row("s1", "e1", "expired", { outcome: "missed" }), row("s1", "e2", "accepted"),
  row("s2", "e1", "sent"), row("s2", "e2", "expired", { outcome: "not_closed" }), row("s2", "e2", "withdrawn", { outcome: "called_off" }),
  row("s3", "e2", "completed"), row("s3", "e2", "expired"), row("s3", "e1", "withdrawn"),
];

test("by candidate: one row per student, stage counts sum to the total, chips count students not meetings", () => {
  const by = meetingsByCandidate(rows);
  assert.equal(by.length, 3);
  for (const c of by) assert.equal(MEETING_STAGES.reduce((t, s) => t + c.stages[s], 0), c.total);
  const s1 = by.find((c) => c.internId === "s1")!;
  assert.deepEqual([s1.total, s1.stages.completed, s1.stages.expired, s1.stages.accepted], [3, 1, 1, 1]);
  assert.deepEqual(s1.companies, ["Co e1", "Co e2"]);
  assert.deepEqual(candidateStageCounts(by), { sent: 1, accepted: 1, completed: 2, expired: 3, withdrawn: 2 });
  assert.equal(by.reduce((t, c) => t + c.total, 0), rows.length);
});

test("by company: totals, students met and completion rate (completed out of completed + expired)", () => {
  const by = meetingsByCompany(rows);
  const e2 = by.find((c) => c.employerId === "e2")!;
  assert.deepEqual([e2.total, e2.students, e2.stages.completed, e2.stages.expired], [5, 3, 1, 2]);
  assert.equal(completionRate(e2.stages), 33);
  assert.equal(completionRate({ sent: 1, accepted: 0, completed: 0, expired: 0, withdrawn: 0 }), null);
  assert.equal(by.reduce((t, c) => t + c.total, 0), rows.length);
});

test("expired reasons: only expired and withdrawn meetings, chips sum to the list, a chip shows its own rows, the candidate filter narrows it", () => {
  const all = listMeetings(rows, { tab: "expired" }, MEETING_DEFAULT_SORT);
  assert.equal(all.closedTotal, 5);
  assert.equal(all.listed.length, 5);
  assert.equal(CLOSED_REASONS.reduce((t, k) => t + all.reasonCounts![k], 0), all.closedTotal);
  assert.deepEqual(all.reasonCounts, { not_accepted: 1, missed: 1, not_joined: 0, not_closed: 1, withdrawn: 1, called_off: 1 });
  const missed = listMeetings(rows, { tab: "expired", reason: "missed" }, MEETING_DEFAULT_SORT);
  assert.deepEqual(missed.listed.map((r) => r.internId), ["s1"]);
  assert.equal(listMeetings(rows, { tab: "expired", intern: "s2" }, MEETING_DEFAULT_SORT).listed.length, 2);
  // The plain list is unchanged and the candidate filter is the "View meetings" link's.
  assert.equal(listMeetings(rows, {}, MEETING_DEFAULT_SORT).listed.length, 9);
  assert.equal(listMeetings(rows, { intern: "s1" }, MEETING_DEFAULT_SORT).listed.length, meetingsByCandidate(rows).find((c) => c.internId === "s1")!.total);
});
