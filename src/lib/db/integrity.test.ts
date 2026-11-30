import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

import { ALLOWED_VALUES, FOREIGN_KEYS, NO_FOREIGN_KEY, UNIQUE_PER_PARENT, fkName, isForeignKeyViolation } from "./integrity.ts";
import * as schema from "./schema.ts";

/**
 * Owner request 30 Nov 2026: the backend must stay correct. Until migration 0061 the database had no foreign keys, so a
 * row could point at a student, employer or offer that did not exist and every screen dropped it differently. These
 * tests keep the rule list complete: a new `*_id` column must be given a foreign key or a written reason it has none.
 */

const tables = new Map<string, Set<string>>();
for (const value of Object.values(schema)) {
  if (value instanceof PgTable) {
    const cfg = getTableConfig(value);
    tables.set(cfg.name, new Set(cfg.columns.map((c) => c.name)));
  }
}

test("every *_id column has a foreign key or a written reason it has none", () => {
  assert.ok(tables.size > 60, `read ${tables.size} tables from the schema; expected the whole schema`);
  const listed = new Set([...FOREIGN_KEYS.map((k) => `${k.table}.${k.column}`), ...Object.keys(NO_FOREIGN_KEY)]);
  const missing: string[] = [];
  for (const [table, cols] of tables) {
    for (const col of cols) if (col.endsWith("_id") && !listed.has(`${table}.${col}`)) missing.push(`${table}.${col}`);
  }
  assert.deepEqual(missing, [], `add these to FOREIGN_KEYS or NO_FOREIGN_KEY in src/lib/db/integrity.ts: ${missing.join(", ")}`);
});

test("every rule names a real table and column, and each column is listed once", () => {
  const seen = new Set<string>();
  for (const k of FOREIGN_KEYS) {
    assert.ok(tables.get(k.table)?.has(k.column), `${k.table}.${k.column} is not in the schema`);
    assert.ok(tables.get(k.parent)?.has("id"), `${k.parent}.id is not in the schema`);
    const key = `${k.table}.${k.column}`;
    assert.ok(!seen.has(key), `${key} listed twice`);
    assert.ok(!(key in NO_FOREIGN_KEY), `${key} is in both lists`);
    seen.add(key);
    assert.ok(fkName(k).length <= 63, `${fkName(k)} is longer than Postgres allows`);
  }
  for (const key of Object.keys(NO_FOREIGN_KEY)) {
    const [t, c] = key.split(".");
    assert.ok(tables.get(t)?.has(c), `${key} (NO_FOREIGN_KEY) is not in the schema`);
  }
  for (const c of [...ALLOWED_VALUES, ...UNIQUE_PER_PARENT]) assert.ok(tables.get(c.table)?.has(c.column), `${c.table}.${c.column} is not in the schema`);
});

test("every rule is created by a migration (a change to the list needs a new migration file)", () => {
  const dir = join(process.cwd(), "drizzle");
  const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  for (const name of [...FOREIGN_KEYS.map(fkName), ...ALLOWED_VALUES.map((c) => c.name), ...UNIQUE_PER_PARENT.map((u) => u.name)]) {
    assert.ok(sql.includes(`'${name}'`) || sql.includes(` ${name} `), `${name} is in integrity.ts but no migration creates it`);
  }
  for (const c of ALLOWED_VALUES) for (const v of c.values) assert.ok(sql.includes(`''${v}''`), `${c.name}: value ${v} is not in any migration`);
});

test("status lists cover what the code calls a proposal status", async () => {
  const { PROPOSAL_STATUSES } = await import("../proposals.ts");
  const allowed = ALLOWED_VALUES.find((c) => c.name === "proposals_status_check")!.values;
  for (const s of PROPOSAL_STATUSES) assert.ok(allowed.includes(s), `proposal status ${s} would be rejected by the database`);
  for (const s of ["hired", "completed", "processing", "expired"]) assert.ok(allowed.includes(s));
});

test("isForeignKeyViolation reads the pg code directly or through a Drizzle wrapper", () => {
  assert.equal(isForeignKeyViolation({ code: "23503" }), true);
  assert.equal(isForeignKeyViolation({ cause: { code: "23503" } }), true);
  assert.equal(isForeignKeyViolation({ code: "23505" }), false);
  assert.equal(isForeignKeyViolation(null), false);
});
