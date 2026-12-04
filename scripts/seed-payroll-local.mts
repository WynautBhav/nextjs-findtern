/**
 * Local-only seed for Billing › Employers › Payroll: 22 payrolls (18 active, 4 inactive) on the DB's existing employers
 * and interns, with realistic month actuals relative to a fixed "today" (2026-12-04). No invoices.
 * Idempotent: its own rows carry created_by = 'seed-payroll' and are deleted first.
 * Run: DATABASE_URL=postgresql://findtern@127.0.0.1:5435/findtern_payroll node --experimental-strip-types scripts/seed-payroll-local.mts
 */
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to seed a non-local database (${host})`);

const MARK = "seed-payroll";
const TODAY = "2026-12-04";
const CURRENT = "2026-12-01";

type Profile = "good" | "mixed" | "late";
type Flag = "emp_overdue" | "cand_overdue" | "missed_ts" | "ts_pending";
type Spec = {
  ago: number; startDay: number; cur: "INR" | "USD"; ctc: number; bps: number; ts: number; tr: number; pay: number; profile: Profile;
  flag?: Flag; end?: { month: string; day: number; reason: string };
};

// ago = months before Dec 2026 the contract started (26 -> Oct 2024, so Year 3 shows). ctc in major units per year.
const SPECS: Spec[] = [
  { ago: 26, startDay: 1, cur: "INR", ctc: 1_800_000, bps: 1250, ts: 5, tr: 10, pay: 15, profile: "good" },
  { ago: 25, startDay: 10, cur: "USD", ctc: 60_000, bps: 1000, ts: 3, tr: 8, pay: 12, profile: "mixed", flag: "emp_overdue" },
  { ago: 18, startDay: 3, cur: "INR", ctc: 1_200_000, bps: 833, ts: 4, tr: 9, pay: 30, profile: "good" },
  { ago: 16, startDay: 15, cur: "INR", ctc: 2_400_000, bps: 1000, ts: 5, tr: 10, pay: 31, profile: "late", flag: "cand_overdue" },
  { ago: 14, startDay: 1, cur: "USD", ctc: 84_000, bps: 1250, ts: 6, tr: 12, pay: 29, profile: "mixed" },
  { ago: 13, startDay: 7, cur: "INR", ctc: 900_000, bps: 1000, ts: 5, tr: 10, pay: 25, profile: "good" },
  { ago: 12, startDay: 1, cur: "INR", ctc: 1_500_000, bps: 1250, ts: 7, tr: 12, pay: 30, profile: "mixed", flag: "ts_pending" },
  { ago: 11, startDay: 20, cur: "USD", ctc: 72_000, bps: 833, ts: 5, tr: 10, pay: 15, profile: "good" },
  { ago: 9, startDay: 1, cur: "INR", ctc: 1_080_000, bps: 1000, ts: 3, tr: 7, pay: 31, profile: "late", flag: "missed_ts" },
  { ago: 9, startDay: 12, cur: "INR", ctc: 3_000_000, bps: 1250, ts: 5, tr: 10, pay: 29, profile: "good" },
  { ago: 8, startDay: 1, cur: "USD", ctc: 96_000, bps: 1000, ts: 6, tr: 14, pay: 20, profile: "mixed" },
  { ago: 7, startDay: 5, cur: "INR", ctc: 840_000, bps: 833, ts: 4, tr: 10, pay: 30, profile: "good", flag: "emp_overdue" },
  { ago: 6, startDay: 1, cur: "INR", ctc: 1_320_000, bps: 1000, ts: 5, tr: 10, pay: 15, profile: "mixed" },
  { ago: 5, startDay: 18, cur: "USD", ctc: 66_000, bps: 1250, ts: 7, tr: 15, pay: 31, profile: "late" },
  { ago: 4, startDay: 1, cur: "INR", ctc: 1_680_000, bps: 1000, ts: 5, tr: 10, pay: 28, profile: "good", flag: "ts_pending" },
  { ago: 3, startDay: 8, cur: "INR", ctc: 960_000, bps: 833, ts: 5, tr: 11, pay: 30, profile: "mixed" },
  { ago: 2, startDay: 1, cur: "USD", ctc: 78_000, bps: 1000, ts: 5, tr: 10, pay: 15, profile: "good" },
  { ago: 2, startDay: 15, cur: "INR", ctc: 1_140_000, bps: 1250, ts: 6, tr: 12, pay: 31, profile: "good", flag: "ts_pending" },
  // inactive (deactivated before today)
  { ago: 24, startDay: 1, cur: "INR", ctc: 1_200_000, bps: 1000, ts: 5, tr: 10, pay: 15, profile: "good", end: { month: "2026-06-01", day: 20, reason: "Contract ended by the employer" } },
  { ago: 20, startDay: 6, cur: "USD", ctc: 60_000, bps: 833, ts: 4, tr: 9, pay: 30, profile: "mixed", end: { month: "2026-02-01", day: 27, reason: "Candidate resigned" } },
  { ago: 14, startDay: 1, cur: "INR", ctc: 1_560_000, bps: 1250, ts: 5, tr: 10, pay: 29, profile: "late", end: { month: "2026-09-01", day: 30, reason: "Converted to the employer's own payroll" } },
  { ago: 9, startDay: 10, cur: "INR", ctc: 720_000, bps: 1000, ts: 5, tr: 10, pay: 31, profile: "mixed", end: { month: "2026-11-01", day: 14, reason: "Engagement paused by mutual agreement" } },
];

// Deterministic PRNG so a rerun produces the same data.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (month: string) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
const dueDate = (month: string, day: number) => `${month.slice(0, 8)}${pad(Math.min(day, lastDay(month)))}`;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
const addMonths = (month: string, n: number) => {
  const t = +month.slice(0, 4) * 12 + (+month.slice(5, 7) - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}-01`;
};
const upTo = (d: string) => (d > TODAY ? null : d);

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("DELETE FROM payroll_months WHERE payroll_id IN (SELECT id FROM payrolls WHERE created_by = $1)", [MARK]);
  await client.query("DELETE FROM payrolls WHERE created_by = $1", [MARK]);

  const emps = (await client.query("SELECT id FROM employers WHERE id <> 'admin' ORDER BY company_name, id")).rows.map((r) => r.id as string);
  const interns = (await client.query("SELECT id FROM users WHERE role = 'intern' AND is_active ORDER BY email LIMIT $1", [SPECS.length])).rows.map((r) => r.id as string);
  if (emps.length < 3 || interns.length < SPECS.length) throw new Error("not enough employers/interns in this database");

  let months = 0;
  for (const [i, s] of SPECS.entries()) {
    const rand = rng(i + 1);
    const startMonth = addMonths(CURRENT, -s.ago);
    const start = `${startMonth.slice(0, 8)}${pad(s.startDay)}`;
    const salary = Math.round((s.ctc * 100) / 12);
    const endMonth = s.end ? s.end.month : CURRENT;
    const deactivatedAt = s.end ? `${dueDate(s.end.month, s.end.day)} 12:00:00` : null;
    const ins = await client.query(
      `INSERT INTO payrolls (employer_id, candidate_id, currency, annual_ctc_minor, fee_bps, timesheet_day, employer_transfer_day, candidate_payout_day,
         start_date, status, deactivated_at, deactivated_reason, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14) RETURNING id`,
      [emps[(i * 5) % emps.length], interns[i], s.cur, s.ctc * 100, s.bps, s.ts, s.tr, s.pay, start, s.end ? "inactive" : "active", deactivatedAt, s.end?.reason ?? null, MARK, `${start} 09:00:00`],
    );
    const id = ins.rows[0].id as string;

    for (let m = startMonth; m <= endMonth; m = addMonths(m, 1)) {
      const tsDue = dueDate(m, s.ts), trDue = dueDate(m, s.tr), payDue = dueDate(m, s.pay);
      const late = s.profile === "late" || (s.profile === "mixed" && rand() < 0.3);
      let ts: string | null = addDays(tsDue, late ? 1 + Math.floor(rand() * 4) : -Math.floor(rand() * 3));
      let emp: string | null = addDays(trDue, late ? 1 + Math.floor(rand() * 5) : Math.floor(rand() * 2));
      let cand: string | null = addDays(payDue, late ? Math.floor(rand() * 3) : -Math.floor(rand() * 2));
      if (cand <= emp) cand = addDays(emp, 1);
      // Nothing recorded in the future; the schedule runs only until the deactivation day.
      ts = upTo(ts); emp = upTo(emp); cand = upTo(cand);
      if (s.end && m === s.end.month) { const cut = dueDate(m, s.end.day); if (emp && emp > cut) emp = null; if (cand && cand > cut) cand = null; if (ts && ts > cut) ts = null; }
      const prev = addMonths(CURRENT, -1);
      if (s.flag === "emp_overdue" && m >= prev) { emp = null; cand = null; }
      if (s.flag === "cand_overdue" && m >= prev) cand = null;
      if (m === CURRENT && s.flag === "missed_ts") ts = null;
      if (m === CURRENT && s.flag === "ts_pending") ts = null;
      const chased = !!s.flag && s.flag !== "ts_pending" && m === prev;
      if (m === CURRENT && !ts && !emp && !cand) continue; // lazily created: nothing recorded yet
      await client.query(
        `INSERT INTO payroll_months (payroll_id, month, timesheet_submitted_on, employer_received_on, candidate_paid_on, salary_paid_minor, last_follow_up_at, nudge_count)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, m, ts, emp, cand, cand ? salary : null, chased ? "2026-12-02 10:30:00" : null, chased ? 1 + (i % 2) : 0],
      );
      months++;
    }
  }
  await client.query("COMMIT");
  console.log(`seeded ${SPECS.length} payrolls (${SPECS.filter((s) => s.end).length} inactive), ${months} month rows`);
} catch (e) {
  await client.query("ROLLBACK").catch(() => {});
  throw e;
} finally {
  await client.end();
}
