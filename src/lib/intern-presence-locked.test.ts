import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { isLockedApi } from "./intern-lock.ts";

// A locked (unpaid) student was never counted online: no beat, no user_presence / presence_minutes row, so the
// admin and college screens said "Never online" for someone active. Navigation stays locked; the beat does not.
test("the intern layout sends the presence heartbeat for locked students too", () => {
  const src = readFileSync(new URL("../app/intern/layout.tsx", import.meta.url), "utf8");
  assert.match(src, /^\s*<PresenceHeartbeat \/>\s*$/m);
  assert.doesNotMatch(src, /lockedNav \? null : <PresenceHeartbeat/);
});

test("the heartbeat API is open to locked students", () => {
  assert.equal(isLockedApi("/api/presence/heartbeat"), false);
});
