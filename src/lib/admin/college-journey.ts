/**
 * One college's journey and health, as the admin dashboard's Colleges tab shows them. The Colleges page and the
 * weekly college report read the same helper, so the three never disagree (owner, 30 Nov 2026). Plain module: the
 * dashboard (client) and the Colleges page (server) both import it.
 */
import { funnel, type FunnelStop } from "./dashboard-board-pure.ts";

export const COLLEGE_STOPS = [
  { k: "onboarded", l: "Onboarded" },
  { k: "verified", l: "Verified" },
  { k: "profile80", l: "Profile 80%+" },
  { k: "aiScored", l: "AI scored" },
  { k: "gotOffer", l: "Got offer" },
  { k: "hired", l: "Hired" },
] as const;

export const COLLEGE_HEALTH = [
  { k: "openToWorkOff", l: "Open to work off" },
  { k: "neverOnline", l: "Never online" },
  { k: "inactive7d", l: "Inactive 7 days" },
  { k: "aiPending", l: "AI pending" },
] as const;

type StopKey = (typeof COLLEGE_STOPS)[number]["k"];
type HealthKey = (typeof COLLEGE_HEALTH)[number]["k"];

/** The fields of the dashboard's BoardCollege this needs (student ids per step and per health flag). */
export type CollegeLine = {
  name: string;
  roster: number;
  drives: number;
  activeDrives: number;
  funnel: Record<StopKey, string[]>;
  health: Record<HealthKey, string[]>;
};

export type JourneyStop = FunnelStop & { key: StopKey; label: string };

/** Each stop counts everyone who got this far; `waiting` is who is still at it (the drop to the next stop). */
export function collegeJourney(c: Pick<CollegeLine, "funnel">): JourneyStop[] {
  const path = funnel(COLLEGE_STOPS.map((s) => c.funnel[s.k]));
  return COLLEGE_STOPS.map((s, i) => ({ ...path[i], key: s.k, label: s.l }));
}

/** The weekly college report: the counts on screen, then health and drives. */
export function weeklyReportRows(c: CollegeLine): (string | number)[][] {
  return [
    ["Measure", "Count"],
    ["Students on the roster", c.roster],
    ...collegeJourney(c).map((s) => [s.label, s.reached.length]),
    ...COLLEGE_HEALTH.map((h) => [h.l, c.health[h.k].length]),
    ["Active drives", c.activeDrives],
    ["Drives not turned off", c.drives],
  ];
}
