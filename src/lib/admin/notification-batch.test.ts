import test from "node:test";
import assert from "node:assert/strict";

import { BATCH_KEY, audienceLabel, isBatchId, undoWarning, withBatchId } from "./notification-batch.ts";

const ID = "3f1c2b4e-8a6d-4e0f-9b1a-2c3d4e5f6a7b";

test("the batch id is stored under a server-owned key and overwrites a client-supplied one", () => {
  assert.equal(BATCH_KEY, "adminBatchId");
  assert.deepEqual(withBatchId({ link: "/intern/proposals" }, ID), { link: "/intern/proposals", adminBatchId: ID });
  assert.equal(withBatchId({ adminBatchId: "someone-elses-batch" }, ID).adminBatchId, ID);
});

test("withBatchId does not change the data it was given", () => {
  const data = { a: 1 };
  withBatchId(data, ID);
  assert.deepEqual(data, { a: 1 });
});

test("only a uuid is a batch id", () => {
  assert.equal(isBatchId(ID), true);
  for (const bad of ["", "abc", "legacy", `${ID}x`, ID.toUpperCase().slice(1), null, undefined, 5]) assert.equal(isBatchId(bad), false, String(bad));
});

test("the undo warning says how many inboxes and how many already read it", () => {
  assert.equal(undoWarning(12, 3), "Removes it from 12 inboxes. 3 already read it.");
  assert.equal(undoWarning(1, 0), "Removes it from 1 inbox. 0 already read it.");
  assert.equal(undoWarning(2, 1), "Removes it from 2 inboxes. 1 already read it.");
  assert.equal(undoWarning(1500, 0), "Removes it from 1,500 inboxes. 0 already read it.");
});

test("an audience reads as candidates and companies, leaving out an empty side", () => {
  assert.equal(audienceLabel(10, 2), "10 candidates and 2 companies");
  assert.equal(audienceLabel(1, 1), "1 candidate and 1 company");
  assert.equal(audienceLabel(0, 3), "3 companies");
  assert.equal(audienceLabel(4, 0), "4 candidates");
});
