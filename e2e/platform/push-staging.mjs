#!/usr/bin/env node
/**
 * Copy the simulated world (a LOCAL database filled by e2e/platform/simulate.mjs) onto the STAGING database, in one
 * transaction: every account, activity and money table is emptied and refilled with the local rows, byte for byte.
 * Kept as they are on staging: the migration record, settings, roles, pricing plans, terms, NDA clauses, website
 * content, the staff accounts (the seed admin is added) and the colleges (same ids as staging; bank details updated).
 *
 *   SOURCE_URL=postgresql://…@127.0.0.1:5435/<db> TARGET_URL=<staging, project zmdrpgmtakhuvcngqjmr> \
 *     node e2e/platform/push-staging.mjs [--yes]
 *
 * Without --yes it is a dry run: the whole copy runs, the checks print, and it rolls back.
 */
import pg from "pg";

const SOURCE = process.env.SOURCE_URL;
const TARGET = process.env.TARGET_URL;
const STAGING_REF = "zmdrpgmtakhuvcngqjmr";
const COMMIT = process.argv.includes("--yes");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(SOURCE ?? "")) throw new Error("SOURCE_URL must be a loopback database");
if (!TARGET || !TARGET.includes(STAGING_REF)) throw new Error(`TARGET_URL must be the staging project (${STAGING_REF})`);
if (/147\.93\.27\.44/.test(TARGET)) throw new Error("Refusing the live database");

const KEEP = new Set(["_ft_migrations", "platform_settings", "admin_roles", "pricing_plans", "employer_terms", "intern_terms", "intern_non_disclosure_clauses", "admins", "colleges"]);
const src = new pg.Client({ connectionString: SOURCE });
const dst = new pg.Client({ connectionString: TARGET, ssl: { rejectUnauthorized: false }, statement_timeout: 300_000 });
await src.connect();
await dst.connect();
const sq = async (s, p = []) => (await src.query(s, p)).rows;
const dq = async (s, p = []) => (await dst.query(s, p)).rows;

const tablesOf = async (q) => (await q(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`)).map((r) => r.table_name);
const srcTables = new Set(await tablesOf(sq));
const dstTables = new Set(await tablesOf(dq));
const tables = [...dstTables].filter((t) => !KEEP.has(t) && !t.startsWith("website_")).sort();
const missing = tables.filter((t) => !srcTables.has(t));
if (missing.length) throw new Error(`tables on staging but not in the source (schema differs): ${missing.join(", ")}`);
const [sm] = await sq(`SELECT max(name) m FROM _ft_migrations`);
const [dm] = await dq(`SELECT max(name) m FROM _ft_migrations`);
if (sm.m !== dm.m) throw new Error(`migration level differs: source ${sm.m}, staging ${dm.m}`);
console.log(`[push] staging ${new URL(TARGET).hostname} · ${tables.length} tables · ${COMMIT ? "WRITE" : "dry run (rolled back)"}`);

await dq("BEGIN");
try {
  await dq("SET CONSTRAINTS ALL DEFERRED");
  for (const t of tables) await dq(`DELETE FROM "${t}"`);
  const counts = {};
  for (const t of tables) {
    const [{ n }] = await sq(`SELECT count(*)::int n FROM "${t}"`);
    counts[t] = n;
    for (let off = 0; off < n; off += 400) {
      // The rows as JSON text, exactly as Postgres prints them (no client-side type parsing), refilled by column name.
      const [{ j }] = await sq(`SELECT json_agg(t)::text j FROM (SELECT * FROM "${t}" ORDER BY 1 OFFSET ${off} LIMIT 400) t`);
      await dq(`INSERT INTO "${t}" SELECT * FROM json_populate_recordset(null::"${t}", $1::json)`, [j]);
    }
  }
  // Staff: the seed admin (the one who acted in the simulation) is added; staging's own staff stay.
  const admins = await sq(`SELECT * FROM admins`);
  for (const a of admins) {
    await dq(`INSERT INTO admins SELECT * FROM json_populate_record(null::admins, $1::json) ON CONFLICT (id) DO NOTHING`, [JSON.stringify(a)]);
  }
  // Colleges: same ids as staging; bank details and partner flags as the simulation used them.
  for (const c of await sq(`SELECT id, bank_account_name, bank_name, bank_account_number, bank_ifsc FROM colleges`)) {
    await dq(`UPDATE colleges SET bank_account_name = $2, bank_name = $3, bank_account_number = $4, bank_ifsc = $5, is_partner = true, is_active = true WHERE id = $1`,
      [c.id, c.bank_account_name, c.bank_name, c.bank_account_number, c.bank_ifsc]);
  }
  // Serial columns continue after the copied rows.
  for (const r of await dq(`SELECT c.table_name t, c.column_name col, pg_get_serial_sequence(format('%I', c.table_name), c.column_name) seq
      FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.column_default LIKE 'nextval%'`)) {
    if (r.seq && tables.includes(r.t)) await dq(`SELECT setval($1, coalesce((SELECT max("${r.col}") FROM "${r.t}"), 0) + 1, false)`, [r.seq]);
  }
  // Checks: every table holds exactly the source's rows; every foreign key holds.
  const off = [];
  for (const t of tables) { const [{ n }] = await dq(`SELECT count(*)::int n FROM "${t}"`); if (n !== counts[t]) off.push(`${t}: ${n} vs ${counts[t]}`); }
  if (off.length) throw new Error(`row counts differ: ${off.join("; ")}`);
  await dq("SET CONSTRAINTS ALL IMMEDIATE"); // deferred foreign keys are checked here
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`[push] ${total} rows copied; counts match; foreign keys hold. Biggest: ${Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => `${t} ${n}`).join(", ")}`);
  if (COMMIT) { await dq("COMMIT"); console.log("[push] committed."); }
  else { await dq("ROLLBACK"); console.log("[push] dry run rolled back. Re-run with --yes to write."); }
} catch (err) {
  await dq("ROLLBACK").catch(() => {});
  throw err;
} finally {
  await src.end();
  await dst.end();
}
