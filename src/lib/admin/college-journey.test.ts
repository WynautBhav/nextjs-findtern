import test from "node:test";
import assert from "node:assert/strict";

import { COLLEGE_HEALTH, COLLEGE_STOPS, collegeJourney, weeklyReportRows, type CollegeLine } from "./college-journey.ts";

// Owner, 30 Nov 2026: "whatever data I can see here (dashboard Colleges) make sure it can be seen here (Colleges page)".
// One helper feeds both screens and the weekly report, so the three never disagree.
const line = (): CollegeLine => ({
  name: "JECRC University",
  roster: 12,
  drives: 2,
  activeDrives: 1,
  funnel: {
    onboarded: ["a", "b", "c", "d", "e"],
    verified: ["a", "b", "c", "d"],
    // "e" is AI scored with a profile under 80%: it still counts as having got past Profile 80%+.
    profile80: ["a", "b", "c"],
    aiScored: ["a", "b", "e"],
    gotOffer: ["a"],
    hired: ["a"],
  },
  health: { openToWorkOff: ["d"], neverOnline: [], inactive7d: ["c", "d"], aiPending: ["c", "d"] },
});

test("collegeJourney: each stop counts who got this far; still-here is the drop to the next stop", () => {
  const j = collegeJourney(line());
  assert.deepEqual(j.map((s) => s.label), COLLEGE_STOPS.map((s) => s.l));
  assert.deepEqual(j.map((s) => s.reached.length), [5, 5, 4, 3, 1, 1]);
  assert.deepEqual(j.map((s) => s.waiting.length), [0, 1, 1, 2, 0, 0]);
  for (let i = 0; i < j.length - 1; i++) assert.equal(j[i].reached.length - j[i + 1].reached.length, j[i].waiting.length, j[i].label);
});

test("weeklyReportRows: the CSV carries the same counts the screens show, not the raw step lists", () => {
  const c = line();
  const rows = weeklyReportRows(c);
  const at = (label: string) => rows.find((r) => r[0] === label)?.[1];
  assert.deepEqual(rows[0], ["Measure", "Count"]);
  assert.equal(at("Students on the roster"), 12);
  // Raw profile80 has 3; the screen shows 4 (e got past it). The report follows the screen.
  assert.equal(at("Profile 80%+"), 4);
  for (const s of collegeJourney(c)) assert.equal(at(s.label), s.reached.length, s.label);
  for (const h of COLLEGE_HEALTH) assert.equal(at(h.l), c.health[h.k].length, h.l);
  assert.equal(at("Active drives"), 1);
  assert.equal(at("Drives not turned off"), 2);
});
