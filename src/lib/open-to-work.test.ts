import assert from "node:assert/strict";
import test from "node:test";

import { openToWorkPatch } from "./open-to-work.ts";

test("switching off stamps when, and keeps the first stamp on repeat saves", () => {
  const first = openToWorkPatch(false, { openToWork: true });
  assert.equal(first.openToWork, false);
  assert.equal(typeof first.hiddenAt, "string");
  const again = openToWorkPatch(false, { openToWork: false, hiddenAt: "2026-10-01T00:00:00.000Z" });
  assert.equal(again.hiddenAt, "2026-10-01T00:00:00.000Z");
});

test("switching on clears the stamp, however long the profile was hidden", () => {
  const on = openToWorkPatch(true, { openToWork: false, hiddenAt: "2025-01-01T00:00:00.000Z" });
  assert.equal(on.openToWork, true);
  assert.equal(on.hiddenAt, null);
});

// Bug sheet 26 Nov: a "Turn on Open to work" nudge can only be judged if the switch-on time is kept.
test("switching on stamps when (openToWorkAt); an already-on profile keeps its stamp", () => {
  const on = openToWorkPatch(true, { openToWork: false, hiddenAt: "2025-01-01T00:00:00.000Z" });
  assert.equal(typeof on.openToWorkAt, "string");
  assert.ok(Math.abs(Date.parse(on.openToWorkAt as string) - Date.now()) < 5000);
  assert.deepEqual(openToWorkPatch(true, { openToWork: true, openToWorkAt: "2026-11-01T00:00:00.000Z" }), { openToWork: true, hiddenAt: null });
});

test("a profile staff hid cannot be switched back on by the intern", () => {
  assert.deepEqual(openToWorkPatch(true, { openToWork: false, hiddenByAdmin: true, hiddenAt: "2026-10-01T00:00:00.000Z" }), {});
});

// Owner rule (30 Nov 2026): 30 days off ends the guarantee for good, so switching back on keeps that end.
test("switching on after 30+ days off stores the guarantee's end; a shorter break does not", () => {
  const long = openToWorkPatch(true, { openToWork: false, hiddenAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
  assert.equal(typeof long.guaranteeEndedAt, "string");
  assert.equal(long.guaranteeEndReason, "open_to_work_off");
  const short = openToWorkPatch(true, { openToWork: false, hiddenAt: new Date(Date.now() - 5 * 86_400_000).toISOString() });
  assert.equal(short.guaranteeEndedAt, undefined);
  // An end already stored (e.g. missed offers) is kept as it was.
  const already = openToWorkPatch(true, { openToWork: false, hiddenAt: "2025-01-01T00:00:00.000Z", guaranteeEndedAt: "2025-06-01T00:00:00.000Z" });
  assert.equal(already.guaranteeEndedAt, undefined);
});

// Owner, 3 Dec 2026: hidden days add up, so switching back on keeps the stretch that just ended.
test("switching on adds the finished stretch to hiddenMsBefore; a repeat on keeps it", () => {
  const day = 86_400_000;
  const on = openToWorkPatch(true, { openToWork: false, hiddenMsBefore: 3 * day, hiddenAt: new Date(Date.now() - 5 * day).toISOString() });
  assert.ok(Math.abs((on.hiddenMsBefore as number) - 8 * day) < 5000);
  assert.equal(on.guaranteeEndedAt, undefined);
  // 25 days before + 6 now = 31 in total: the end is stored.
  const over = openToWorkPatch(true, { openToWork: false, hiddenMsBefore: 25 * day, hiddenAt: new Date(Date.now() - 6 * day).toISOString() });
  assert.equal(over.guaranteeEndReason, "open_to_work_off");
  assert.equal("hiddenMsBefore" in openToWorkPatch(true, { openToWork: true, hiddenMsBefore: 3 * day }), false);
});
