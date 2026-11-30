import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { approvalOf } from "./approval-status.ts";
import { approvalSql } from "./approval-status-sql.ts";

const dialect = new PgDialect();
const text = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("a missing, empty or non-string approvalStatus is Approved; explicit values keep their meaning", () => {
  assert.equal(approvalOf({}), "Approved");
  assert.equal(approvalOf(null), "Approved");
  assert.equal(approvalOf(undefined), "Approved");
  assert.equal(approvalOf({ approvalStatus: "" }), "Approved");
  assert.equal(approvalOf({ approvalStatus: "  " }), "Approved");
  assert.equal(approvalOf({ approvalStatus: 7 }), "Approved");
  assert.equal(approvalOf({ approvalStatus: "\t Pending\n" }), "Pending"); // the SQL twin trims the same whitespace class (\s), not only spaces
  assert.equal(approvalOf({ approvalStatus: "Pending" }), "Pending");
  assert.equal(approvalOf({ approvalStatus: "Rejected" }), "Rejected");
  assert.equal(approvalOf({ approvalStatus: "Approved" }), "Approved");
});

test("the SQL twin applies the same rule: string-typed, trimmed, empty means Approved", () => {
  const q = dialect.sqlToQuery(approvalSql(sql`"o"."extra_data"`)).sql;
  assert.equal(
    q,
    `COALESCE(CASE WHEN jsonb_typeof("o"."extra_data"->'approvalStatus') = 'string' THEN NULLIF(regexp_replace("o"."extra_data"->>'approvalStatus', '^\\s+|\\s+$', '', 'g'), '') END, 'Approved')`,
  );
});

test("every reader of the approval status goes through the one rule", () => {
  for (const f of ["./admin/intern-query.ts", "./employer-pool.ts", "./admin/reports/interns-load.ts"]) assert.match(text(f), /approvalSql\(/, f);
  assert.match(text("./college/student-readiness-db.ts"), /approvalOf\(/);
  for (const f of ["./admin/intern-query.ts", "./employer-pool.ts", "./admin/reports/interns-load.ts", "./college/student-readiness-db.ts"])
    assert.doesNotMatch(text(f), /->>'approvalStatus'/, f);
});
