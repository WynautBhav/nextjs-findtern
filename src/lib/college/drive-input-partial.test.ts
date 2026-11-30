import assert from "node:assert/strict";
import test from "node:test";

import { driveInput } from "./drive-input.ts";

const base = { title: "Placement drive", startsAt: "2030-01-10T09:00:00Z", endsAt: "2030-01-20T09:00:00Z" };

test("B18: a partial edit leaves description, eligibility and the hand lists undefined, so the update keeps the saved ones", () => {
  const r = driveInput.safeParse(base);
  assert.ok(r.success, JSON.stringify(r.error?.issues));
  for (const k of ["description", "eligibility", "includeUserIds", "excludeUserIds", "invitedEmployers"] as const) {
    assert.equal(r.data[k], undefined, k);
  }
  // Drizzle's update().set() skips undefined keys, so none of these would be written.
  assert.deepEqual(Object.keys(r.data).filter((k) => (r.data as Record<string, unknown>)[k] !== undefined).sort(), ["endsAt", "startsAt", "title"]);
});

test("B18: values that are sent, including an explicit clear, still arrive", () => {
  const r = driveInput.safeParse({ ...base, description: " hi ", eligibility: { minCgpa: 7 }, includeUserIds: [], excludeUserIds: ["a"] });
  assert.ok(r.success);
  assert.equal(r.data.description, "hi");
  assert.deepEqual(r.data.eligibility, { minCgpa: 7 });
  assert.deepEqual(r.data.includeUserIds, []);
  assert.deepEqual(r.data.excludeUserIds, ["a"]);
});
