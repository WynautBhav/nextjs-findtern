import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";

import { cgpaSqlText } from "./cgpa-sql.ts";
import { cgpaOf } from "../candidate-pro-filters.ts";

/**
 * B12: the college's CGPA is SQL (cgpa-sql.ts), the employer's is JS (cgpaOf). One table of raw values runs through both.
 * `js` and `sql` are the expected CGPA (null = no CGPA). Rows with `diff` are KNOWN, documented differences: the JS side
 * trims and strips "%" and "/10" and ignores the case of the type, the SQL side does not. Everything else must agree.
 * The SQL half runs only on a scratch college database (like fixb-db.test.ts); the JS half always runs.
 */
type Row = { score: string; type: string; js: number | null; sql: number | null; diff?: string };
const ROWS: Row[] = [
  { score: "7", type: "cgpa", js: 7, sql: 7 },
  { score: "7.0", type: "cgpa", js: 7, sql: 7 },
  { score: "6.99", type: "cgpa", js: 6.99, sql: 6.99 },
  { score: "7.01", type: "cgpa", js: 7.01, sql: 7.01 },
  { score: "8.49", type: "cgpa", js: 8.49, sql: 8.49 },
  { score: "8.5", type: "cgpa", js: 8.5, sql: 8.5 },
  { score: "6.995", type: "cgpa", js: 7, sql: 7 },
  { score: "7.996", type: "cgpa", js: 8, sql: 8 },
  { score: "8.4651", type: "cgpa", js: 8.47, sql: 8.47 },
  { score: "10", type: "cgpa", js: 10, sql: 10 },
  { score: "10.5", type: "cgpa", js: null, sql: null },
  { score: "0", type: "cgpa", js: 0, sql: 0 },
  { score: "", type: "cgpa", js: null, sql: null },
  { score: "abc", type: "cgpa", js: null, sql: null },
  { score: "85", type: "percentage", js: 8.95, sql: 8.95 },
  { score: "76", type: "percentage", js: 8, sql: 8 },
  { score: "95", type: "percentage", js: 10, sql: 10 },
  { score: "100", type: "percentage", js: 10, sql: 10 },
  { score: "101", type: "percentage", js: null, sql: null },
  { score: "10.5", type: "", js: 1.11, sql: 1.11 },
  { score: "8.5", type: "", js: 8.5, sql: 8.5 },
  { score: "76.0475", type: "percentage", js: 8.01, sql: 8.01 },
  { score: " 7", type: "cgpa", js: 7, sql: null, diff: "JS trims" },
  { score: "7/10", type: "cgpa", js: 7, sql: null, diff: "JS strips /10" },
  { score: "7%", type: "percentage", js: 0.74, sql: null, diff: "JS strips %" },
  { score: "8.5", type: "CGPA", js: 8.5, sql: null, diff: "SQL compares the type case-sensitively" },
];

test("B12: JS cgpaOf gives the table's value (rounded once, half up, like the SQL)", () => {
  for (const r of ROWS) assert.equal(cgpaOf(r.score, r.type)?.value ?? null, r.js, `${JSON.stringify(r.score)} as ${r.type || "(no type)"}`);
});

test("B12: 6.995 passes a 7 cut-off on the employer side as it does on the college side", () => {
  assert.ok((cgpaOf("6.995", "cgpa")?.value ?? 0) >= 7);
  assert.ok((cgpaOf("7.996", "cgpa")?.value ?? 0) >= 8);
});

const url = process.env.DATABASE_URL ?? "";
const scratch = /127\.0\.0\.1:5549\d\/findtern_ca_/.test(url);

test("B12: the SQL gives the table's value, and agrees with JS except on the documented rows", { skip: !scratch && "no scratch college DB" }, async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN");
    for (const r of ROWS) {
      const academics = "($1::jsonb)";
      const { rows } = await c.query(`SELECT ${cgpaSqlText(academics)} AS v`, [JSON.stringify({ score: r.score, ...(r.type ? { scoreType: r.type } : {}) })]);
      const got = rows[0].v === null ? null : Number(rows[0].v);
      assert.equal(got, r.sql, `${JSON.stringify(r.score)} as ${r.type || "(no type)"}`);
      if (!r.diff) assert.equal(got, r.js);
    }
  } finally {
    await c.query("ROLLBACK").catch(() => undefined);
    await c.end();
  }
});
