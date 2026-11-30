import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// There is no local database in the gates, so this pins the SQL text (as employer-no-intern-pay.test.ts does for source).
const src = readFileSync(new URL("./master-data.ts", import.meta.url), "utf8");

test("B9: Master data's college TPO name and email fall back to colleges.tpo_name / tpo_email", () => {
  assert.match(src, /coalesce\(\(SELECT a\.name FROM \$\{schema\.collegeAdmins\}[^]*?LIMIT 1\), c\.tpo_name\) AS tpo_name/);
  assert.match(src, /coalesce\(\(SELECT a\.email FROM \$\{schema\.collegeAdmins\}[^]*?LIMIT 1\), c\.tpo_email\) AS tpo_email/);
});
