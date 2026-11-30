// Shared database helpers for the QA seed and its cleanup: the target gate, the connection, count snapshots and the
// batch insert. The seed and the cleanup both go through assertSafeTarget() BEFORE any connection is opened.
import { readFileSync } from "node:fs";
import pg from "pg";

import { pkOf } from "./plan.mjs";

/** Provider keys the seed process must never hold: nothing here may send mail, SMS or push, or touch a payment gateway. */
export function scrubEnv() {
  for (const k of Object.keys(process.env)) {
    if (/^(SMTP_|RAZORPAY_|VAPID_|MAIL_|SENDGRID|RESEND|TWILIO|PAYMENTS_|SCHEDULERS|OUTBOX_|CRON_SECRET|FIREFLIES_|INCRUITER_)/.test(k)) delete process.env[k];
  }
  process.env.MAIL_MODE = "log";
  process.env.SCHEDULERS = "off";
}

/** DATABASE_URL from the explicit --env-file (only that one key is read) or from the process env. Never from a default .env. */
export function readDatabaseUrl(envFile) {
  if (envFile) {
    const text = readFileSync(envFile, "utf8");
    const m = text.match(/^\s*(?:export\s+)?DATABASE_URL\s*=\s*(.*)$/m);
    if (!m) throw new Error(`No DATABASE_URL in ${envFile}`);
    return m[1].trim().replace(/^["']|["']$/g, "");
  }
  if (!process.env.DATABASE_URL) throw new Error("Pass --env-file=<file with DATABASE_URL> or set DATABASE_URL. The scripts never fall back to a default .env.");
  return process.env.DATABASE_URL;
}

/**
 * Refuses everything but the one expected Supabase project. The URL is parsed here and never printed.
 * Returns only non-secret facts (host class, ref, region) for the log line.
 */
export function assertSafeTarget(url, expectRef) {
  let u;
  try { u = new URL(url); } catch { throw new Error("DATABASE_URL does not parse."); }
  const host = u.hostname.toLowerCase();
  if (host === "147.93.27.44" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === "localhost" || host === "127.0.0.1") {
    throw new Error("Refusing: the target is a bare IP / local host (the legacy Hostinger VPS or a local DB). This seed runs on the Findtern Supabase project only.");
  }
  if (!host.includes("supabase")) throw new Error("Refusing: the host is not a Supabase host.");
  if (!expectRef || !/^[a-z0-9]{20}$/.test(expectRef)) throw new Error("Pass --expect-ref=<the 20-character Supabase project ref you intend to write to>.");
  const userRef = u.username.startsWith("postgres.") ? u.username.slice("postgres.".length) : null;
  const hostRef = host.match(/^db\.([a-z0-9]{20})\.supabase\.co$/)?.[1] ?? null;
  const ref = userRef ?? hostRef;
  if (ref !== expectRef) throw new Error("Refusing: the project ref in DATABASE_URL is not the expected one.");
  if (!host.includes("ap-southeast-1")) throw new Error("Refusing: the host is not the ap-southeast-1 pooler of the Findtern project.");
  return { host: "supabase", region: "ap-southeast-1", ref: `${ref.slice(0, 4)}…${ref.slice(-4)}`, db: u.pathname.slice(1) };
}

export async function connect(url) {
  const u = new URL(url);
  u.searchParams.delete("sslmode");
  const client = new pg.Client({
    connectionString: u.toString(),
    ssl: { rejectUnauthorized: (process.env.DATABASE_SSL_REJECT_UNAUTHORIZED ?? "").trim().toLowerCase() !== "false" },
    connectionTimeoutMillis: 15_000,
    query_timeout: 60_000,
  });
  await client.connect();
  return client;
}

const ident = (s) => `"${s.replace(/"/g, '""')}"`;

/** Total rows and seeded rows (by manifest id) of every table, read inside the current transaction. */
export async function snapshot(client, manifest, tables) {
  const out = {};
  for (const t of tables) {
    const pk = pkOf(t);
    const ids = manifest[t] ?? [];
    const r = await client.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE ${ident(pk)} = ANY($1::text[]))::int AS seeded FROM ${ident(t)}`, [ids]);
    out[t] = { total: r.rows[0].total, seeded: r.rows[0].seeded, untagged: r.rows[0].total - r.rows[0].seeded };
  }
  return out;
}

/** Every column the plan writes exists, and every NOT NULL column without a default is written by every row. */
export async function preflightSchema(client, tables) {
  const r = await client.query(
    `SELECT table_name, column_name, is_nullable, column_default, is_generated FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [Object.keys(tables)],
  );
  const cols = new Map();
  for (const row of r.rows) {
    if (!cols.has(row.table_name)) cols.set(row.table_name, new Map());
    cols.get(row.table_name).set(row.column_name, row);
  }
  const problems = [];
  for (const [t, rows] of Object.entries(tables)) {
    const known = cols.get(t);
    if (!known) { problems.push(`table ${t} does not exist`); continue; }
    const written = new Set(rows.flatMap((row) => Object.keys(row)));
    for (const c of written) if (!known.has(c)) problems.push(`${t}.${c} does not exist`);
    for (const [c, info] of known) {
      if (info.is_nullable === "NO" && info.column_default === null && info.is_generated !== "ALWAYS") {
        const missing = rows.filter((row) => row[c] === undefined || row[c] === null).length;
        if (missing) problems.push(`${t}.${c} is NOT NULL with no default but ${missing} planned row(s) leave it empty`);
      }
    }
  }
  return problems;
}

/** Natural unique keys that are not the primary key: a row of someone else holding one of them would silently swallow our insert. */
const NATURAL = {
  users: [["email"], ["phone_number", "country_code"]],
  employers: [["company_email"], ["phone_number", "country_code"]],
  colleges: [["slug"], ["code"]],
  college_admins: [["email"]],
  admins: [["email"]],
  college_roster: [["email", "college_id"]],
  college_drives: [["token_hash"]],
  intern_onboarding: [["aadhaar_number"], ["pan_number"]],
  college_memberships: [["user_id"]],
};

export async function naturalKeyConflicts(client, tables) {
  const problems = [];
  for (const [t, keys] of Object.entries(NATURAL)) {
    const rows = tables[t] ?? [];
    for (const cols of keys) {
      const [main, ...rest] = cols;
      const vals = rows.map((r) => r[main]).filter((v) => v !== null && v !== undefined);
      if (!vals.length) continue;
      const pk = pkOf(t);
      const mine = rows.map((r) => r[pk]);
      const extra = rest.map((c, i) => ` AND ${ident(c)} = ANY($${i + 3}::text[])`).join("");
      const params = [vals, mine, ...rest.map((c) => [...new Set(rows.map((r) => r[c]))])];
      const r = await client.query(`SELECT ${ident(main)} AS v FROM ${ident(t)} WHERE ${ident(main)} = ANY($1::text[]) AND ${ident(pk)} <> ALL($2::text[])${extra} LIMIT 5`, params);
      if (r.rowCount) problems.push(`${t}(${cols.join(",")}): ${r.rowCount} existing row(s) not ours already hold a planned key`);
    }
  }
  return problems;
}

/**
 * INSERT-only batch insert through jsonb_populate_recordset (column types come from the table itself, no per-row round
 * trips). Rows whose primary key already exists are left out first, and ON CONFLICT DO NOTHING is the second belt: running
 * twice inserts nothing. Returns { planned, existing, inserted }.
 */
export async function insertRows(client, table, rows) {
  const pk = pkOf(table);
  let todo = rows;
  if (table === "presence_minutes") {
    // Keyed by (user, minute) and the minutes move with "now": a user who already has seeded minutes is done.
    const have = await client.query(`SELECT DISTINCT user_id FROM presence_minutes WHERE user_id = ANY($1::text[])`, [[...new Set(rows.map((r) => r.user_id))]]);
    const done = new Set(have.rows.map((r) => r.user_id));
    todo = rows.filter((r) => !done.has(r.user_id));
  } else {
    const have = await client.query(`SELECT ${ident(pk)} AS k FROM ${ident(table)} WHERE ${ident(pk)} = ANY($1::text[])`, [rows.map((r) => r[pk])]);
    const done = new Set(have.rows.map((r) => r.k));
    todo = rows.filter((r) => !done.has(r[pk]));
  }
  const groups = new Map();
  for (const row of todo) {
    const sig = Object.keys(row).sort().join(",");
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(row);
  }
  let inserted = 0;
  for (const [sig, group] of groups) {
    const cols = sig.split(",").map(ident).join(", ");
    const r = await client.query(
      `INSERT INTO ${ident(table)} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${ident(table)}, $1::jsonb) ON CONFLICT DO NOTHING`,
      [JSON.stringify(group)],
    );
    inserted += r.rowCount ?? 0;
  }
  return { planned: rows.length, existing: rows.length - todo.length, inserted };
}

export const q = ident;
