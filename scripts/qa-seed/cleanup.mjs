#!/usr/bin/env node
/**
 * Removes exactly what seed.mjs inserted (tag QA_SEED_2026_11) and nothing else.
 *
 *   node scripts/qa-seed/cleanup.mjs --dry-run --env-file=<file with DATABASE_URL> --expect-ref=<20-char Supabase ref>
 *   QA_SEED_CONFIRM=VAIBHAV_SAID_CLEANUP node scripts/qa-seed/cleanup.mjs --commit --env-file=… --expect-ref=…
 *   … add --include-dependents to also delete rows that testing created ON the seeded accounts (see below).
 *
 * Deletes by manifest id only (the ids are recomputed from the tag, so they match ~/hermes-team/handoffs/qa-seed-manifest.json),
 * and where a table has a tag column the delete ALSO requires the tag on the row: an id that points at an untagged row aborts.
 * The delete order is the reverse of the insert order. No UPDATE anywhere. --dry-run rolls back.
 *
 * Dependents: rows the app wrote while someone tested with the seeded accounts (a notification, an offer, a presence row…).
 * They point at seeded ids and are reported either way; they are deleted only with --include-dependents. Money rows
 * (intern_payments, intern_payouts, employer_payments, timesheets) are NEVER deleted: if one points at a seeded account the
 * cleanup stops and says so.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { assertSafeTarget, connect, readDatabaseUrl, scrubEnv } from "./db.mjs";
import { cleanupBody } from "./cleanup-core.mjs";
import { buildPlan, manifestOf, TAG, TABLE_ORDER } from "./plan.mjs";

const MANIFEST = join(homedir(), "hermes-team", "handoffs", "qa-seed-manifest.json");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const dry = flag("dry-run");
  const commit = flag("commit");
  if (dry === commit) throw new Error("Pass exactly one of --dry-run or --commit.");
  if (commit && process.env.QA_SEED_CONFIRM !== "VAIBHAV_SAID_CLEANUP") throw new Error("--commit needs QA_SEED_CONFIRM=VAIBHAV_SAID_CLEANUP (Vaibhav asked for the cleanup).");
  const includeDependents = flag("include-dependents");

  const url = readDatabaseUrl(arg("env-file"));
  const target = assertSafeTarget(url, arg("expect-ref"));
  scrubEnv();
  console.log(`[qa-cleanup] target: ${target.host} ${target.region} ref ${target.ref} db ${target.db} | mode: ${commit ? "COMMIT" : "dry run (rolled back)"} | tag ${TAG}${includeDependents ? " | + dependents" : ""}`);

  // The ids come from the tag (deterministic), and must equal the manifest file when one exists.
  const plan = buildPlan({ seedKey: "x".repeat(64), hash: () => "" });
  const manifest = manifestOf(plan);
  if (existsSync(MANIFEST)) {
    const file = JSON.parse(readFileSync(MANIFEST, "utf8")).ids;
    for (const t of TABLE_ORDER) if (JSON.stringify(file?.[t] ?? []) !== JSON.stringify(manifest[t])) throw new Error(`The manifest file and the plan disagree on ${t}. Stopping.`);
  }

  const client = await connect(url);
  let exit = 0;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL statement_timeout = '120s'");
    await cleanupBody(client, plan, { commit, includeDependents });
    if (commit) { await client.query("COMMIT"); console.log("[qa-cleanup] committed."); }
    else { await client.query("ROLLBACK"); console.log("[qa-cleanup] dry run done: ROLLED BACK."); }
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[qa-cleanup] FAILED, rolled back:", e.code ?? "", e.message);
    exit = 1;
  } finally {
    await client.end();
  }
  process.exit(exit);
}

main().catch((e) => { console.error("[qa-cleanup] FAILED:", e.message); process.exit(1); });
