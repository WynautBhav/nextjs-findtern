import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { PgDialect, getTableConfig } from "drizzle-orm/pg-core";

import { internOnboarding } from "../db/schema.ts";
import { latestOnboardingOrder } from "./latest-onboarding.ts";
import { isNewestOnboarding } from "../onboarding-newest.ts";

const dialect = new PgDialect();
const SRC = resolve("src");
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

test("one onboarding row per user is read in the order the list reads it: newest created_at (nulls last), then id", () => {
  const order = latestOnboardingOrder(internOnboarding).map((o) => dialect.sqlToQuery(sql`${o}`).sql).join(", ");
  assert.equal(order, `"intern_onboarding"."created_at" DESC NULLS LAST, "intern_onboarding"."id" desc`);
  assert.match(dialect.sqlToQuery(isNewestOnboarding()).sql, /ORDER BY "n"\."created_at" DESC NULLS LAST, "n"\."id" DESC LIMIT 1/);
  assert.equal(getTableConfig(internOnboarding).columns.some((c) => c.name === "user_id" && c.isUnique), false, "user_id is not unique, so reads must pick the newest row");
});

test("no `.limit(1)` read of intern_onboarding by user id lacks an ORDER BY (it would pick any row)", () => {
  const bad: string[] = [];
  for (const f of walk(SRC)) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\.limit\(1\)/g)) {
      const stmt = src.slice(src.lastIndexOf("select(", m.index), m.index); // this query only, not a neighbour in a Promise.all
      if (/internOnboarding\.userId,/.test(stmt) && !/orderBy|latestOnboardingOrder|isNewestOnboarding/.test(stmt)) {
        bad.push(`${f.replace(SRC, "src")}:${src.slice(0, m.index).split("\n").length}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});
