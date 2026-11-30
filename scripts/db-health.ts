/**
 * Read-only data health check against the rules in src/lib/db/integrity.ts. Prints one line per problem and exits 1
 * when any count is above zero. Never writes.
 *
 *   DATABASE_URL=… npm run db:health
 *
 * Checks: rows pointing at nothing (per foreign key), constraints missing or still NOT VALID, students with two
 * onboarding or documents rows, status values outside the allowed lists, "hired" status vs hired date, and employer
 * payments whose order notes name offers missing from employer_payment_proposals. Info only: paid by flag vs row.
 */
import pg from "pg";

import { ALLOWED_VALUES, FOREIGN_KEYS, UNIQUE_PER_PARENT, fkName } from "../src/lib/db/integrity.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const client = new pg.Client({ connectionString: url });
await client.connect();
const host = new URL(url).hostname;
const n = async (sql: string) => Number((await client.query<{ n: string }>(sql)).rows[0]?.n ?? 0);
const exists = async (table: string) => (await client.query("SELECT to_regclass($1) AS t", [`public.${table}`])).rows[0].t !== null;

const problems: string[] = [];
const check = (label: string, count: number) => { if (count > 0) problems.push(`${String(count).padStart(6)}  ${label}`); };
/** Worth knowing, not wrong: printed, never fails the check. */
const notes: string[] = [];
const info = (label: string, count: number) => { if (count > 0) notes.push(`${String(count).padStart(6)}  ${label}`); };

try {
  for (const k of FOREIGN_KEYS) {
    if (!(await exists(k.table)) || !(await exists(k.parent))) continue;
    check(`${k.table}.${k.column} -> ${k.parent} (rows pointing at nothing)`,
      await n(`SELECT count(*) AS n FROM "${k.table}" c WHERE c."${k.column}" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "${k.parent}" p WHERE p.id = c."${k.column}")`));
  }
  const present = new Set((await client.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace`)).rows.map((r) => r.conname));
  for (const name of [...FOREIGN_KEYS.map(fkName), ...ALLOWED_VALUES.map((c) => c.name)]) if (!present.has(name)) check(`constraint ${name} is missing (the next migrate run retries it)`, 1);
  for (const u of UNIQUE_PER_PARENT) {
    if (!(await n(`SELECT count(*) AS n FROM pg_indexes WHERE schemaname = 'public' AND indexname = '${u.name}'`))) check(`unique index ${u.name} is missing`, 1);
  }
  const notValid = (await client.query<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND NOT convalidated`)).rows;
  for (const r of notValid) check(`constraint ${r.conname} is NOT VALID (old rows break it; new writes are still checked)`, 1);
  for (const u of UNIQUE_PER_PARENT) {
    check(`${u.table}: ${u.column} with more than one row`, await n(`SELECT count(*) AS n FROM (SELECT 1 FROM "${u.table}" GROUP BY "${u.column}" HAVING count(*) > 1) x`));
  }
  for (const c of ALLOWED_VALUES) {
    const list = c.values.map((v) => `'${v}'`).join(", ");
    check(`${c.table}.${c.column} outside (${c.values.join(", ")})`, await n(`SELECT count(*) AS n FROM "${c.table}" WHERE "${c.column}" IS NOT NULL AND lower("${c.column}") NOT IN (${list})`));
  }
  // The paid rule accepts either source (isInternPaid / feePaidSql); legacy and admin-marked fees can live in the flag only.
  info("students paid by the legacy flag only (no payment row; counted as paid, no revenue)",
    await n(`SELECT count(*) AS n FROM intern_onboarding o WHERE o.extra_data->'payment'->>'isPaid' = 'true' AND NOT EXISTS (SELECT 1 FROM intern_payments p WHERE p.intern_id = o.user_id AND p.status = 'paid')`));
  info("students with a paid payment row but no legacy flag (counted as paid)",
    await n(`SELECT count(*) AS n FROM intern_payments p WHERE p.status = 'paid' AND NOT EXISTS (SELECT 1 FROM intern_onboarding o WHERE o.user_id = p.intern_id AND o.extra_data->'payment'->>'isPaid' = 'true')`));
  check("offers hired or completed with no hired date", await n(`SELECT count(*) AS n FROM proposals WHERE status IN ('hired', 'completed') AND hired_at IS NULL`));
  check("offers with a hired date but not hired or completed", await n(`SELECT count(*) AS n FROM proposals WHERE hired_at IS NOT NULL AND status NOT IN ('hired', 'completed')`));
  if (await exists("employer_payment_proposals")) {
    check("employer payments naming an offer that is not linked in employer_payment_proposals",
      await n(`SELECT count(*) AS n FROM employer_payments ep, LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(ep.raw->'notes'->'proposalIds') = 'array' THEN ep.raw->'notes'->'proposalIds' ELSE '[]'::jsonb END) AS ids(pid)
                WHERE EXISTS (SELECT 1 FROM proposals p WHERE p.id = ids.pid) AND NOT EXISTS (SELECT 1 FROM employer_payment_proposals l WHERE l.payment_id = ep.id AND l.proposal_id = ids.pid)`));
  }
} finally {
  await client.end();
}

console.log(`db:health on ${host}: ${problems.length ? `${problems.length} problem(s)` : "clean"}`);
for (const p of problems) console.log(p);
if (notes.length) console.log("info (not problems):");
for (const p of notes) console.log(p);
process.exit(problems.length ? 1 : 0);
