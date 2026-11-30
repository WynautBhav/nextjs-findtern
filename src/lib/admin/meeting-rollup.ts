/**
 * The Meetings view's By candidate and By company rows. Pure, over the rows the Meetings list's own filters leave
 * (filterMeetings), each meeting in exactly one stage (meetingStage), so a row's stage counts always sum to its Total
 * and a row's Total is the list that row's "View meetings" opens.
 */
import { MEETING_STAGES, type MeetingRow, type MeetingStage } from "./meeting-stage.ts";

type Stages = Record<MeetingStage, number>;
const noStages = (): Stages => Object.fromEntries(MEETING_STAGES.map((s) => [s, 0])) as Stages;
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

export type CandidateMeetings = { internId: string; candidate: string; total: number; stages: Stages; companies: string[]; last: string | null };
export type CompanyMeetings = { employerId: string; company: string; total: number; stages: Stages; students: number; last: string | null };

type Row = Pick<MeetingRow, "internId" | "candidate" | "employerId" | "company" | "stage" | "createdAt">;

export function meetingsByCandidate(rows: readonly Row[]): CandidateMeetings[] {
  const out = new Map<string, CandidateMeetings>();
  for (const r of rows) {
    const c = out.get(r.internId) ?? { internId: r.internId, candidate: r.candidate, total: 0, stages: noStages(), companies: [], last: null };
    c.total += 1;
    c.stages[r.stage] += 1;
    if (!c.companies.includes(r.company)) c.companies.push(r.company);
    c.last = later(c.last, r.createdAt);
    out.set(r.internId, c);
  }
  return [...out.values()];
}

export function meetingsByCompany(rows: readonly Row[]): CompanyMeetings[] {
  const out = new Map<string, CompanyMeetings>();
  const met = new Map<string, Set<string>>();
  for (const r of rows) {
    const c = out.get(r.employerId) ?? { employerId: r.employerId, company: r.company, total: 0, stages: noStages(), students: 0, last: null };
    const ids = met.get(r.employerId) ?? new Set<string>();
    ids.add(r.internId);
    met.set(r.employerId, ids);
    c.total += 1;
    c.stages[r.stage] += 1;
    c.students = ids.size;
    c.last = later(c.last, r.createdAt);
    out.set(r.employerId, c);
  }
  return [...out.values()];
}

/** Completed out of the meetings that reached their time (completed + expired); null before any did. */
export function completionRate(s: Stages): number | null {
  const done = s.completed + s.expired;
  return done ? Math.round((s.completed / done) * 100) : null;
}

/** By candidate's stage chips: students with at least one meeting in each stage, over the rows given. */
export function candidateStageCounts(rows: readonly CandidateMeetings[]): Stages {
  return Object.fromEntries(MEETING_STAGES.map((s) => [s, rows.filter((r) => r.stages[s] > 0).length])) as Stages;
}
