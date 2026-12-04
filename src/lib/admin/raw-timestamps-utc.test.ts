import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

/**
 * `db.execute` hands a plain `timestamp` back zone-less, and `new Date(str)` reads that in the HOST zone: 5h30 off on an
 * IST host (an online student never shows "Online now"). Every raw timestamp these loaders return is therefore converted
 * with AT TIME ZONE 'UTC' in SQL (the way college/scope.ts does). A static check: no DB is needed, and it fails on any
 * host zone, which a runtime check could only do under TZ=Asia/Kolkata.
 */
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

const EXPECT: Record<string, string[]> = {
  "./dashboard-board.ts": [
    `("users".created_at AT TIME ZONE 'UTC') AS created_at`,
    `(greatest(p.last_seen_at, cp.last_seen_at) AT TIME ZONE 'UTC') AS last_seen_at`,
    `(pr.created_at AT TIME ZONE 'UTC') AS created_at, (pr.hired_at AT TIME ZONE 'UTC') AS hired_at`,
    `(created_at AT TIME ZONE 'UTC') AS created_at, onboarding_completed`,
  ],
  "./master-data.ts": [
    `(max(created_at) AT TIME ZONE 'UTC') AS last FROM`,
    `(max(created_at) AT TIME ZONE 'UTC') FROM`,
    `(f.created_at AT TIME ZONE 'UTC') AS created_at, (f.called_at AT TIME ZONE 'UTC') AS called_at`,
    `(\${E.createdAt} AT TIME ZONE 'UTC') AS created_at`,
    `(p.last_seen_at AT TIME ZONE 'UTC') AS last_seen_at`,
    `(pr.hired_at AT TIME ZONE 'UTC') AS hired_at, pr.offer_details, pr.currency, (pr.created_at AT TIME ZONE 'UTC') AS created_at`,
    `(c.created_at AT TIME ZONE 'UTC') AS created_at`,
    `) AT TIME ZONE 'UTC') AS last_tpo_at`,
    `WHERE n.college_id = c.id) AT TIME ZONE 'UTC') AS last_nudge_at`,
  ],
  "./reports/interns-load.ts": [
    `(created_at AT TIME ZONE 'UTC') AS created_at, (last_seen AT TIME ZONE 'UTC') AS last_seen`,
  ],
  // The Intern dashboard's hire dates must match the Employers dashboard's (typed select, already UTC).
  "./finance/intern-tree-load.ts": [`p.currency, (p.hired_at AT TIME ZONE 'UTC') AS hired_at`],
};

for (const [file, needles] of Object.entries(EXPECT)) {
  test(`${file.slice(2)} returns raw timestamps as UTC instants`, () => {
    const src = read(file);
    for (const needle of needles) assert.ok(src.includes(needle), `missing: ${needle}`);
  });
}
