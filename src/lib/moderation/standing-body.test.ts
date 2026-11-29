import assert from "node:assert/strict";
import { test } from "node:test";

import { parseStandingBody, WARNINGS_OFF } from "./standing-body.ts";

const ok = { reason: "off_platform_contact", evidenceNote: "Shared a number on the call", expectedViolations: 0 };

test("admin standing: a warning (violation) is refused with 400 and the freeze message", () => {
  assert.deepEqual(parseStandingBody({ ...ok, action: "violation" }), { ok: false, error: "Warnings are switched off. Freeze the account instead." });
  assert.equal(WARNINGS_OFF, "Warnings are switched off. Freeze the account instead.");
});

test("admin standing: freeze and unfreeze still pass; junk is invalid", () => {
  assert.equal(parseStandingBody({ ...ok, action: "freeze" }).ok, true);
  assert.equal(parseStandingBody({ ...ok, action: "unfreeze" }).ok, true);
  assert.deepEqual(parseStandingBody({ ...ok, action: "delete" }), { ok: false, error: "Invalid request" });
  assert.deepEqual(parseStandingBody(null), { ok: false, error: "Invalid request" });
});
