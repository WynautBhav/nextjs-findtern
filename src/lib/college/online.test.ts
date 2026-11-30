import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ONLINE_WINDOW_MS as COLLEGE_WINDOW } from "./constants.ts";
import { ONLINE_WINDOW_MS as WINDOW, isOnline } from "../presence-logic.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("B2: a student never seen is not online, whatever else touched their record", () => {
  assert.equal(isOnline(null, NOW), false);
  assert.equal(isOnline(undefined, NOW), false);
  // The college screens pass lastSeenAt alone: no `lastSeenAt ?? lastActivityAt` fallback is left in them.
  for (const f of ["../../components/college/student-cards.tsx", "../../app/college/students/[id]/page.tsx"]) {
    assert.doesNotMatch(read(f), /lastSeenAt\s*\?\?\s*[\w.]*lastActivityAt/, f);
  }
});

test("B2: online means a heartbeat inside the window", () => {
  assert.equal(isOnline(new Date(NOW - 10_000), NOW), true);
  assert.equal(isOnline(new Date(NOW - WINDOW), NOW), true);
  assert.equal(isOnline(new Date(NOW - WINDOW - 1), NOW), false);
  assert.equal(isOnline(new Date(NOW - 3 * 60_000), NOW), false);
});

test("B3: one online window for employer, college and admin", () => {
  assert.equal(COLLEGE_WINDOW, WINDOW);
  assert.equal(WINDOW, 90_000);
  const admin = read("../admin/dashboard-board.ts");
  assert.match(admin, /ONLINE_WINDOW_MS/);
  assert.doesNotMatch(admin, /ONLINE_MS\b/);
});
