#!/usr/bin/env node
/**
 * QA seed, tag QA_SEED_2026_11. INSERT-only, idempotent, runs in one transaction.
 *
 *   node scripts/qa-seed/seed.mjs --dry-run --env-file=<file with DATABASE_URL> --expect-ref=<20-char Supabase ref>
 *   QA_SEED_CONFIRM=VAIBHAV_SAID_GO node scripts/qa-seed/seed.mjs --commit --env-file=… --expect-ref=…
 *
 * --dry-run does everything a commit does, prints the counts, and ROLLS BACK. Run it first, every time.
 * --commit needs QA_SEED_CONFIRM=VAIBHAV_SAID_GO. Neither flag = refuses.
 * The script has no UPDATE and no DELETE. Mail, SMS, payments, push and schedulers are never touched: it inserts rows
 * directly (never through an API route), holds none of the provider keys, and writes no order, payment, outbox, push
 * or hired row.
 *
 * Files written (never printed): ~/hermes-team/handoffs/qa-seed-manifest.json (ids only, 0600),
 * ~/hermes-team/handoffs/qa-seed-credentials.local.md (logins and drive links, 0600, --commit only),
 * ~/hermes-team/reports/findtern-seed-counts-{before,after}.json (--commit) or findtern-seed-dryrun-counts.json (--dry-run).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hash } from "@node-rs/argon2";

import { assertSafeTarget, connect, readDatabaseUrl, scrubEnv } from "./db.mjs";
import { printSummary, seedBody } from "./seed-core.mjs";
import { buildPlan, manifestOf, TAG, TABLE_ORDER } from "./plan.mjs";

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const HOME = homedir();
const HANDOFFS = join(HOME, "hermes-team", "handoffs");
const REPORTS = join(HOME, "hermes-team", "reports");
const CREDS = join(HANDOFFS, "qa-seed-credentials.local.md");
const MANIFEST = join(HANDOFFS, "qa-seed-manifest.json");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const flag = (name) => process.argv.includes(`--${name}`);

function seedKeyFromFile() {
  if (!existsSync(CREDS)) return null;
  return readFileSync(CREDS, "utf8").match(/^seed_key:\s*([0-9a-f]{64})\s*$/m)?.[1] ?? null;
}

async function main() {
  const dry = flag("dry-run");
  const commit = flag("commit");
  if (dry === commit) throw new Error("Pass exactly one of --dry-run or --commit.");
  if (commit && process.env.QA_SEED_CONFIRM !== "VAIBHAV_SAID_GO") throw new Error("--commit needs QA_SEED_CONFIRM=VAIBHAV_SAID_GO (Vaibhav's go).");

  // 1. Gate: nothing connects before this passes.
  const url = readDatabaseUrl(arg("env-file"));
  const target = assertSafeTarget(url, arg("expect-ref"));
  scrubEnv();
  console.log(`[qa-seed] target: ${target.host} ${target.region} ref ${target.ref} db ${target.db} | mode: ${commit ? "COMMIT" : "dry run (rolled back)"} | tag ${TAG}`);

  // 2. Plan. The seed key (derives every password and drive token) is persisted on the first commit only.
  const existingKey = seedKeyFromFile();
  const seedKey = existingKey ?? randomBytes(32).toString("hex");
  const collected = [];
  buildPlan({ seedKey, hash: (p) => { collected.push(p); return ""; } });
  const hashes = new Map();
  for (const p of collected) hashes.set(p, await hash(p, ARGON));
  const plan = buildPlan({ seedKey, hash: (p) => hashes.get(p) });
  const manifest = manifestOf(plan);
  const tables = TABLE_ORDER.filter((t) => plan.tables[t].length);

  mkdirSync(HANDOFFS, { recursive: true });
  mkdirSync(REPORTS, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify({ tag: TAG, committed: false, generatedFromPlan: true, counts: Object.fromEntries(tables.map((t) => [t, manifest[t].length])), ids: manifest }, null, 1));
  chmodSync(MANIFEST, 0o600);

  const client = await connect(url);
  let exit = 0;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL statement_timeout = '120s'");

    const { before, after, rows, verdicts } = await seedBody(client, plan);
    printSummary(plan, rows, verdicts);

    const counts = { tag: TAG, at: new Date().toISOString(), mode: commit ? "commit" : "dry-run (inside the transaction, rolled back)", before, after };
    if (commit) {
      // Credentials first (0600), so a commit never leaves accounts without a record of how to open them.
      writeCredentials(plan, seedKey);
      await client.query("COMMIT");
      writeFileSync(join(REPORTS, "findtern-seed-counts-before.json"), JSON.stringify({ tag: TAG, at: counts.at, before }, null, 1));
      writeFileSync(join(REPORTS, "findtern-seed-counts-after.json"), JSON.stringify({ tag: TAG, at: counts.at, after }, null, 1));
      writeFileSync(MANIFEST, JSON.stringify({ tag: TAG, committed: true, committedAt: counts.at, counts: Object.fromEntries(tables.map((t) => [t, manifest[t].length])), ids: manifest }, null, 1));
      console.log("[qa-seed] committed.");
    } else {
      await client.query("ROLLBACK");
      writeFileSync(join(REPORTS, "findtern-seed-dryrun-counts.json"), JSON.stringify(counts, null, 1));
      console.log("[qa-seed] dry run done: ROLLED BACK. Nothing was kept.");
    }
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("[qa-seed] FAILED, rolled back:", e.code ?? "", e.message);
    exit = 1;
  } finally {
    await client.end();
  }
  process.exit(exit);
}

function writeCredentials(plan, seedKey) {
  const L = [];
  L.push(`# QA seed ${TAG}: credentials and links (LOCAL ONLY, chmod 600, never paste into chat, wiki or reports)`, "", `seed_key: ${seedKey}`, "");
  L.push("## Logins (College TPO and Employer; students cannot sign in except the ones listed)", "", "| role | key | email | password |", "|---|---|---|---|");
  for (const l of plan.logins) L.push(`| ${l.role} | ${l.key} | ${l.email} | ${l.password} |`);
  L.push("", "## Drive magic links (the link is the credential; origin is the Findtern app URL)", "", "| drive | state | college | link |", "|---|---|---|---|");
  for (const t of plan.tokens) L.push(`| ${t.drive} | ${t.state} | ${t.college} | ${plan.origin}${t.path} |`);
  writeFileSync(CREDS, `${L.join("\n")}\n`);
  chmodSync(CREDS, 0o600);
}

main().catch((e) => { console.error("[qa-seed] FAILED:", e.message); process.exit(1); });
