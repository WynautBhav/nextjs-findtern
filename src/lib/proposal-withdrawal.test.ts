import assert from "node:assert/strict";
import { test } from "node:test";

import { WITHDRAW_REASON_MAX, normalizeWithdrawReason, withdrawReasonError } from "./proposal-withdrawal.ts";

test("an employer withdrawing must give a reason of at least 3 characters", () => {
  assert.equal(withdrawReasonError("employer", undefined), "Say why you are withdrawing this offer.");
  assert.equal(withdrawReasonError("employer", ""), "Say why you are withdrawing this offer.");
  assert.equal(withdrawReasonError("employer", "  ok "), "Say why you are withdrawing this offer.");
  assert.equal(withdrawReasonError("employer", "Role filled"), null);
});

test("an admin withdrawing may leave the reason out", () => {
  assert.equal(withdrawReasonError("admin", undefined), null);
  assert.equal(withdrawReasonError("admin", ""), null);
});

test("the stored reason is trimmed, capped and empty becomes null", () => {
  assert.equal(normalizeWithdrawReason("  Role filled  "), "Role filled");
  assert.equal(normalizeWithdrawReason("   "), null);
  assert.equal(normalizeWithdrawReason(undefined), null);
  assert.equal(normalizeWithdrawReason("x".repeat(WITHDRAW_REASON_MAX + 5))?.length, WITHDRAW_REASON_MAX);
});
