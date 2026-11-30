import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { PgDialect } from "drizzle-orm/pg-core";

import { internOnboarding, users } from "./db/schema.ts";
import { latestOnboardingJoin } from "./admin/latest-onboarding.ts";

const text = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// user_id is not unique: a student with an old Approved row and a newer Rejected row must be decided by the newer one.
test("the pool joins on the newest onboarding row only, so an old Approved row cannot outvote a new Rejected one", () => {
  const q = new PgDialect().sqlToQuery(latestOnboardingJoin(internOnboarding, users.id)).sql;
  assert.match(q, /ORDER BY x\.created_at DESC NULLS LAST, x\.id DESC LIMIT 1/);
});

test("every employer-pool and readiness read joins intern_onboarding through the newest-row condition", () => {
  const files = [
    "./employer-pool.ts",
    "../app/employer/candidates/_query.ts",
    "./college/student-readiness-db.ts",
    "../app/api/employer/[id]/full-time-offer/route.ts",
    "../app/employer/dashboard/page.tsx",
  ];
  for (const f of files) {
    const src = text(f);
    const joins = [...src.matchAll(/\.(?:inner|left)Join\(schema\.internOnboarding,([^\n]*)/g)];
    assert.ok(joins.length > 0, f);
    for (const j of joins) assert.match(j[1], /latestOnboardingJoin\(|isNewestOnboarding\(/, `${f}: ${j[0]}`);
  }
});

test("the activity timeline reads the newest onboarding row and the one approval meaning", () => {
  const src = text("./admin/record-activity.ts");
  assert.match(src, /latestOnboardingOrder\(O\)/);
  assert.match(src, /approvalOf\(/);
});

test("dashboard board and master data pick the newest row in the same order as latestOnboardingOrder", () => {
  for (const f of ["./admin/dashboard-board.ts", "./admin/master-data.ts"]) {
    const src = text(f);
    assert.doesNotMatch(src, /ORDER BY io\.created_at DESC LIMIT 1/, f);
    assert.match(src, /ORDER BY io\.created_at DESC NULLS LAST, io\.id DESC LIMIT 1/, f);
  }
});
