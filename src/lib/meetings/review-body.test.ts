import assert from "node:assert/strict";
import { test } from "node:test";

import { parseReviewBody } from "./review-body.ts";

const base = { party: "intern", reason: "off_platform_contact", note: "Shared a number on the call", expectedViolations: 0 };

test("meeting review: warn is refused with 400 and the freeze message", () => {
  assert.deepEqual(parseReviewBody({ ...base, action: "warn" }), { ok: false, error: "Warnings are switched off. Freeze the account instead." });
});

test("meeting review: dismiss and freeze still pass; junk is invalid", () => {
  assert.equal(parseReviewBody({ ...base, action: "freeze" }).ok, true);
  assert.equal(parseReviewBody({ action: "dismiss", note: "Fine, her own mail" }).ok, true);
  assert.deepEqual(parseReviewBody({ ...base, action: "ban" }), { ok: false, error: "Invalid request" });
});
