#!/usr/bin/env node
/**
 * Same copy as push-staging.mjs, over HTTPS (Supabase Management API), for networks that block Postgres ports.
 * 1. The local rows are uploaded in chunks into a scratch schema on staging (reseed_stage.chunks).
 * 2. ONE `DO` block (atomic: all or nothing) empties the account/activity/money tables, refills them from the chunks,
 *    adds the seed admin, updates the colleges' bank details, moves serials on, and checks every row count and every
 *    foreign key. Dry run (no --yes): the block ends with an exception carrying the checks, so everything rolls back.
 * 3. The scratch schema is dropped.
 *
 *   SOURCE_URL=postgresql://…@127.0.0.1:5435/<db> node e2e/platform/push-staging-https.mjs [--yes]
 * Token: SUPABASE_ACCESS_TOKEN, else ~/.supabase/access-token (the Supabase CLI login). Never printed.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import pg from "pg";

const REF = "zmdrpgmtakhuvcngqjmr"; // the staging project, and only it
const SOURCE = process.env.SOURCE_URL;
const COMMIT = process.argv.includes("--yes");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(SOURCE ?? "")) throw new Error("SOURCE_URL must be a loopback database");
const tokenFile = `${homedir()}/.supabase/access-token`;
const TOKEN = (process.env.SUPABASE_ACCESS_TOKEN ?? (existsSync(tokenFile) ? readFileSync(tokenFile, "utf8") : "")).trim();
if (!TOKEN) throw new Error("No Supabase token: run `npx supabase login` first");

async function sql(query, attempt = 0) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ query }),
  });
  const text = await res.text();
  // The Management API throttles bursts: wait and try again (up to ~2 minutes).
  if ((res.status === 429 || res.status >= 502) && attempt < 8) { await new Promise((r) => setTimeout(r, 2000 * 2 ** Math.min(attempt, 5))); return sql(query, attempt + 1); }
  if (!res.ok) { const e = new Error(`HTTP ${res.status}: ${text.slice(0, 1500)}`); e.body = text; throw e; }
  return JSON.parse(text);
}

const KEEP = new Set(["_ft_migrations", "platform_settings", "admin_roles", "pricing_plans", "employer_terms", "intern_terms", "intern_non_disclosure_clauses", "admins", "colleges"]);
const src = new pg.Client({ connectionString: SOURCE });
await src.connect();
const sq = async (s, p = []) => (await src.query(s, p)).rows;
const lit = (s) => { const tag = `j${randomBytes(6).toString("hex")}`; if (s.includes(`$${tag}$`)) throw new Error("tag clash"); return `$${tag}$${s}$${tag}$`; };

const srcTables = new Set((await sq(`SELECT table_name t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).map((r) => r.t));
const dstTables = (await sql(`SELECT table_name t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).map((r) => r.t);
const tables = dstTables.filter((t) => !KEEP.has(t) && !t.startsWith("website_")).sort();
const missing = tables.filter((t) => !srcTables.has(t));
if (missing.length) throw new Error(`tables on staging but not in the source: ${missing.join(", ")}`);
const [sm] = await sq(`SELECT max(name) m FROM _ft_migrations`);
const [dm] = await sql(`SELECT max(name) m FROM _ft_migrations`);
if (sm.m !== dm.m) throw new Error(`migration level differs: source ${sm.m}, staging ${dm.m}`);
console.log(`[push] staging project ${REF} · ${tables.length} tables · ${COMMIT ? "WRITE" : "dry run (rolled back)"}`);

// 1. Upload.
await sql(`DROP SCHEMA IF EXISTS reseed_stage CASCADE; CREATE SCHEMA reseed_stage; CREATE TABLE reseed_stage.chunks (tbl text NOT NULL, seq int NOT NULL, rows jsonb NOT NULL, PRIMARY KEY (tbl, seq));
  CREATE TABLE reseed_stage.expect (tbl text PRIMARY KEY, n int NOT NULL);`);
const counts = {};
let bytes = 0;
for (const t of [...tables, "admins", "colleges"]) {
  const [{ n }] = await sq(`SELECT count(*)::int n FROM "${t}"`);
  counts[t] = n;
  // Chunks of about 1.5 MB of JSON: few requests, each well under the API's body limit.
  let seq = 0, batch = [], size = 0;
  const flush = async () => {
    if (!batch.length) return;
    const j = `[${batch.join(",")}]`;
    bytes += j.length;
    await sql(`INSERT INTO reseed_stage.chunks (tbl, seq, rows) VALUES (${lit(t)}, ${seq++}, ${lit(j)}::jsonb)`);
    batch = []; size = 0;
  };
  for (let off = 0; off < n; off += 2000) {
    for (const { r } of await sq(`SELECT row_to_json(t)::text r FROM (SELECT * FROM "${t}" ORDER BY 1 OFFSET ${off} LIMIT 2000) t`)) {
      batch.push(r); size += r.length;
      if (size > 1_500_000) await flush();
    }
  }
  await flush();
}
await sql(`INSERT INTO reseed_stage.expect (tbl, n) VALUES ${tables.map((t) => `(${lit(t)}, ${counts[t]})`).join(", ")}`);
console.log(`[push] uploaded ${(bytes / 1e6).toFixed(1)} MB in chunks; ${Object.values(counts).reduce((a, b) => a + b, 0)} rows`);

// 2. Swap, in one atomic block.
const list = `ARRAY[${tables.map(lit).join(", ")}]::text[]`;
const block = `DO $swap$
DECLARE t text; r record; bad text := ''; got int; total int := 0;
BEGIN
  SET CONSTRAINTS ALL DEFERRED;
  FOREACH t IN ARRAY ${list} LOOP EXECUTE format('DELETE FROM %I', t); END LOOP;
  FOR r IN SELECT * FROM reseed_stage.chunks WHERE tbl = ANY(${list}) ORDER BY tbl, seq LOOP
    EXECUTE format('INSERT INTO %I SELECT * FROM jsonb_populate_recordset(null::%I, $1)', r.tbl, r.tbl) USING r.rows;
  END LOOP;
  -- Staff: the seed admin is added; staging's own staff stay as they are.
  FOR r IN SELECT * FROM reseed_stage.chunks WHERE tbl = 'admins' LOOP
    INSERT INTO admins SELECT * FROM jsonb_populate_recordset(null::admins, r.rows) ON CONFLICT (id) DO NOTHING;
  END LOOP;
  -- Colleges: same ids as staging; bank details as the simulation used them.
  FOR r IN SELECT x.* FROM reseed_stage.chunks c, jsonb_populate_recordset(null::colleges, c.rows) x WHERE c.tbl = 'colleges' LOOP
    UPDATE colleges SET bank_account_name = r.bank_account_name, bank_name = r.bank_name, bank_account_number = r.bank_account_number, bank_ifsc = r.bank_ifsc, is_partner = true, is_active = true WHERE id = r.id;
  END LOOP;
  -- Serial columns continue after the copied rows.
  FOR r IN SELECT c.table_name tb, c.column_name col, pg_get_serial_sequence(format('%I', c.table_name), c.column_name) seq
      FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.column_default LIKE 'nextval%' AND c.table_name = ANY(${list}) LOOP
    IF r.seq IS NOT NULL THEN EXECUTE format('SELECT setval(%L, coalesce((SELECT max(%I) FROM %I), 0) + 1, false)', r.seq, r.col, r.tb); END IF;
  END LOOP;
  FOR r IN SELECT * FROM reseed_stage.expect LOOP
    EXECUTE format('SELECT count(*)::int FROM %I', r.tbl) INTO got;
    total := total + got;
    IF got <> r.n THEN bad := bad || format('%s %s<>%s; ', r.tbl, got, r.n); END IF;
  END LOOP;
  IF bad <> '' THEN RAISE EXCEPTION 'row counts differ: %', bad; END IF;
  SET CONSTRAINTS ALL IMMEDIATE; -- every deferred foreign key is checked here
  ${COMMIT ? "" : "RAISE EXCEPTION 'DRYRUN_OK rows=% (rolled back)', total;"}
END $swap$;`;
try {
  await sql(block);
  console.log("[push] committed.");
} catch (err) {
  if (!COMMIT && /DRYRUN_OK/.test(err.body ?? "")) console.log(`[push] dry run passed: ${(err.body.match(/DRYRUN_OK[^"\\]*/) ?? [""])[0]}`);
  else { console.error(`[push] FAILED, nothing changed: ${err.message.slice(0, 1200)}`); process.exitCode = 1; }
} finally {
  await sql(`DROP SCHEMA IF EXISTS reseed_stage CASCADE`).catch((e) => console.error("[push] could not drop reseed_stage:", e.message.slice(0, 200)));
  await src.end();
}
if (COMMIT && !process.exitCode) {
  const after = await sql(`SELECT (SELECT count(*) FROM users WHERE role = 'intern') students, (SELECT count(*) FROM employers) employers, (SELECT count(*) FROM proposals) proposals, (SELECT count(*) FROM employer_payments) payments`);
  console.log("[push] staging now:", JSON.stringify(after[0]));
}
