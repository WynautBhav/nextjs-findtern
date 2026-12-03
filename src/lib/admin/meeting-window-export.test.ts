import test from "node:test";
import assert from "node:assert/strict";

import { contactLine, meetingWindowRows } from "./meeting-window-export.ts";
import type { MeetingRow } from "./meeting-stage.ts";

const row: MeetingRow = {
  id: "m1", kind: "interview", stage: "accepted", outcome: "booked" as MeetingRow["outcome"], internId: "u1", candidate: "Asha Rao", employerId: "e1", company: "Brightwell",
  projectId: null, project: "Data intern", track: "internship", campus: false, driveTitle: null, round: 2, status: "scheduled",
  slots: ["2026-12-05T04:30:00.000Z", "2026-12-06T04:30:00.000Z"], startsAt: "2026-12-05T04:30:00.000Z", timezone: null, proposedBy: "employer", respondBy: null,
  meetingLink: "https://meet.example/abc", employerJoinedAt: null, cancelledBy: null, cancelReason: null, notes: null, reason: null, feedback: null, proposalId: null,
  createdAt: "2026-12-01T05:00:00.000Z", updatedAt: null,
  candidateEmail: "asha@example.com", candidatePhone: "+91 98765 43210", employerName: "Ravi", employerEmail: "ravi@brightwell.example", employerPhone: null,
};

test("the meeting window CSV carries the name, email and phone lines the window shows", () => {
  const rows = meetingWindowRows(row);
  const get = (field: string) => rows.find((r) => r.field === field)?.value;
  assert.equal(get("Candidate contact"), "asha@example.com · +91 98765 43210");
  assert.equal(get("Employer contact"), "Ravi · ravi@brightwell.example · No phone");
  assert.equal(get("Meeting link"), "https://meet.example/abc");
  assert.match(get("Slots offered") ?? "", /\(picked\)/);
  assert.equal(get("Kind"), "Interview, round 2 · Data intern");
});

test("a missing email or phone reads as such, never blank", () => {
  assert.equal(contactLine(null, null), "No email · No phone");
});
