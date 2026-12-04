#!/usr/bin/env node
/**
 * Local seed for Billing and payments > Employers (Stipend, Invoices, Promo codes), so each list can be checked with 20+
 * realistic rows. Idempotent: every row it makes is tagged (ids start `seedeb_`, order ids `seb_`, promo ids `seedeb_`,
 * `raw.seed = 'emp-billing-dec4'`), and a rerun deletes exactly those rows and makes them again, in one transaction.
 * It never touches any other row (the refunds seed `refund-qa-dec4`, real data, other seeds).
 *
 *   set -a; . /path/to/emp-billing.env; set +a      # gives PGBASE (…@127.0.0.1:5435/<anything>)
 *   node e2e/seed-emp-billing.mjs                   # wipe its own rows, seed, print the counts
 *   node e2e/seed-emp-billing.mjs --counts          # only print the counts
 *   EMP_BILLING_DATABASE_URL=postgresql://…         # instead of PGBASE
 *
 * LOCAL ONLY: refuses unless the host is 127.0.0.1 or localhost AND the database is `findtern_emp_billing`. The connection
 * string is never printed. "Today" is 2026-12-04 (IST) unless SEED_TODAY=YYYY-MM-DD says otherwise: every due date is
 * worked out from it, so the Overdue / Due today / Due this week / Upcoming spread holds on any run.
 * No real payment and no e-mail: payments are plain rows marked paid, the nudges are plain notification rows.
 */
process.env.TZ = "UTC";
import { createRequire } from "node:module";

const SEED = "emp-billing-dec4";
const DB_NAME = "findtern_emp_billing";
const TODAY = process.env.SEED_TODAY || "2026-12-04";

/* ───────────────────────────── connection guard ───────────────────────────── */

function connectionUrl() {
  const direct = process.env.EMP_BILLING_DATABASE_URL;
  const base = process.env.PGBASE;
  const url = direct || (base ? base.replace(/\/[^/]*$/, `/${DB_NAME}`) : "");
  if (!url) throw new Error("Set PGBASE (source the emp-billing env file) or EMP_BILLING_DATABASE_URL.");
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error("The database URL is not a valid URL.");
  }
  if (!["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("Refused: the database host is not 127.0.0.1 or localhost.");
  if (u.pathname !== `/${DB_NAME}`) throw new Error(`Refused: the database is not ${DB_NAME}.`);
  return url;
}

function loadPg() {
  for (const from of [process.cwd() + "/", "/home/wynautbhav/findtern-qa-tools/"]) {
    try {
      return createRequire(from)("pg");
    } catch {
      /* try the next place */
    }
  }
  throw new Error("pg is not installed (link node_modules, or use ~/findtern-qa-tools).");
}

/* ───────────────────────────────── dates ───────────────────────────────── */

const DAY = 86_400_000;
const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d, n) => iso(dayMs(d) + n * DAY);
function addMonths(d, n) {
  const [y, m, dd] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(dd, last)));
}
/** Instant (ISO, UTC) of a wall-clock time on an Indian calendar day. */
const atIst = (d, hh = 11, mm = 0) => new Date(dayMs(d) + ((hh * 60 + mm) - 330) * 60_000).toISOString();
const istStart = (d) => atIst(d, 0, 0);
const istEnd = (d) => new Date(dayMs(d) + DAY - 330 * 60_000 - 1).toISOString();
const maxDay = (a, b) => (a > b ? a : b);

/** The stipend dates of month k (1-based) of an engagement starting `start`: lib/billing-plan.ts stipendMonthDates. */
function monthDates(start, k) {
  const internPayOn = addMonths(start, k);
  const employerDueOn = addDays(internPayOn, -2);
  return { internPayOn, employerDueOn, payableFrom: addDays(employerDueOn, -15) };
}

/* ─────────────────────────── the world (declarative) ─────────────────────────── */

const FEE = { INR: 500_000, USD: 5_000 };
const STD_FEE_MAJOR = { INR: 5000, USD: 50 };

const EMPLOYERS = [
  // company, contact, city, state, country, pincode, gstin, currency
  ["Brightwave Technologies", "Rhea Banerjee", "Bengaluru", "Karnataka", "India", "560001", "29AAKCB4821M1ZP", "INR"],
  ["Marigold Analytics", "Sandeep Rathore", "Jaipur", "Rajasthan", "India", "302001", "08AAFCM3321K1ZV", "INR"],
  ["Northbridge Labs", "Karan Oberoi", "Mumbai", "Maharashtra", "India", "400001", "27AAGCN7710D1ZQ", "INR"],
  ["Kestrel Payments", "Nandini Arora", "Gurugram", "Haryana", "India", "122001", null, "INR"],
  ["Lotus Health Tech", "Dr. Suresh Reddy", "Hyderabad", "Telangana", "India", "500001", "36AAHCL1904B1ZX", "INR"],
  ["Pinecone Retail", "Meenal Chouhan", "Udaipur", "Rajasthan", "India", "313001", null, "INR"],
  ["Orbit Studio", "Tanvi Malhotra", "New Delhi", "Delhi", "India", "110001", "07AAJCO5532H1Z2", "INR"],
  ["Saffron Digital", "Jignesh Patel", "Ahmedabad", "Gujarat", "India", "380001", null, "INR"],
  ["Harbor & Pine Inc.", "Emily Carter", "San Francisco", "California", "United States", "94105", null, "USD"],
  ["Meridian Cloud Ltd", "Oliver Grant", "London", "England", "United Kingdom", "EC2A 4BX", null, "USD"],
  ["Ashoka Textiles Tech", "Lakshmi Narayanan", "Chennai", "Tamil Nadu", "India", "600001", "33AAKCA8890E1ZT", "INR"],
];
const ROLE = ["Product Intern", "Data Analyst Intern", "Backend Developer Intern", "Payments Operations Intern", "Health Data Intern", "Retail Marketing Intern", "UI Design Intern", "Growth Marketing Intern", "Frontend Developer Intern", "Cloud Support Intern", "Business Analyst Intern"];

const FIRST = ["Aarav", "Diya", "Kabir", "Ananya", "Rohan", "Ishita", "Vihaan", "Meera", "Arjun", "Saanvi", "Reyansh", "Navya", "Aditya", "Kiara", "Krish", "Riya", "Dev", "Pooja", "Ayaan", "Tanvi", "Neel", "Sneha", "Yash", "Aisha", "Harsh", "Divya", "Karan", "Nisha", "Manav", "Prisha", "Siddharth", "Ritika", "Varun", "Anjali", "Tejas", "Kavya", "Om", "Shreya", "Rishi", "Zoya", "Lakshya", "Mira", "Parth", "Trisha", "Atharv", "Sana", "Ira", "Jay", "Esha", "Veer"];
const LAST = ["Mehta", "Kapoor", "Iyer", "Nair", "Sharma", "Verma", "Reddy", "Gupta", "Joshi", "Bhatt", "Menon", "Singh", "Patel", "Desai", "Rao", "Kulkarni", "Chopra", "Malhotra", "Agarwal", "Bose", "Das", "Pillai", "Shetty", "Jain", "Saxena", "Mishra", "Thakur", "Banerjee", "Chauhan", "Khanna", "Sinha", "Ghosh", "Kohli", "Naidu", "Rathore", "Ahuja", "Tripathi", "Bansal", "Sethi", "Dutta", "Arora", "Hegde", "Mukherjee", "Bajaj", "Shah", "Rawat", "Kaur", "Pandey", "Soni", "Yadav"];

/**
 * Internship hires. e = employer number (1-based). plan: P post-paid (fee + Month 1 first, each later month at its due day),
 * M pay-at-start monthly (grandfathered), U paid in full. p = months paid. when: {d} the next month's due day is today + d
 * days (P), {due} the next month's start day (M), {start} the start day (U, or P with nothing left).
 * promo = a code from PROMOS, only on a paid-in-full hire (U): checkout refuses a code on a monthly or post-paid order. ts = the latest sheet's status.
 */
const H = (n, e, plan, months, p, when, cur, fee, drive, promo, ts) => ({ n, e, plan, months, p, when, cur, fee, drive, promo, ts });
const HIRES = [
  H(1, 1, "P", 3, 0, { d: -12 }, "INR", 1, 0, null, ""),
  H(2, 2, "P", 3, 1, { d: -5 }, "INR", 1, 1, null, "submitted"),
  H(3, 9, "P", 3, 1, { d: -3 }, "USD", 1, 0, null, "draft"),
  H(4, 3, "M", 3, 1, { due: "2026-11-28" }, "INR", 1, 0, null, ""),
  H(5, 4, "M", 3, 2, { due: "2026-12-02" }, "INR", 1, 0, null, "draft"),
  H(6, 5, "P", 6, 1, { d: -1 }, "INR", 0, 0, null, "draft"),
  H(7, 6, "P", 2, 1, { d: 0 }, "INR", 1, 0, null, "submitted"),
  H(8, 10, "P", 3, 1, { d: 0 }, "USD", 1, 0, null, "draft"),
  H(9, 7, "M", 2, 1, { due: "2026-12-04" }, "INR", 1, 0, null, "draft"),
  H(10, 8, "P", 3, 1, { d: 2 }, "INR", 1, 0, null, "submitted"),
  H(11, 11, "P", 6, 1, { d: 3 }, "INR", 1, 1, null, "draft"),
  H(12, 9, "P", 3, 1, { d: 5 }, "USD", 1, 0, null, ""),
  H(13, 1, "M", 3, 1, { due: "2026-12-07" }, "INR", 1, 0, null, ""),
  H(14, 2, "P", 2, 1, { d: 6 }, "INR", 1, 0, null, "draft"),
  H(15, 3, "P", 3, 1, { d: 10 }, "INR", 1, 1, null, "submitted"),
  H(16, 4, "P", 6, 1, { d: 14 }, "INR", 0, 0, null, ""),
  H(17, 10, "P", 3, 1, { d: 21 }, "USD", 1, 0, null, ""),
  H(18, 5, "P", 6, 2, { d: 27 }, "INR", 1, 0, null, "draft"),
  H(19, 6, "P", 3, 2, { d: 31 }, "INR", 1, 0, null, "draft"),
  H(20, 7, "M", 3, 1, { due: "2026-12-20" }, "INR", 1, 0, null, ""),
  H(21, 9, "M", 6, 2, { due: "2027-01-01" }, "USD", 1, 0, null, ""),
  H(22, 8, "P", 6, 2, { d: 40 }, "INR", 1, 1, null, "submitted"),
  H(23, 11, "P", 6, 2, { d: 29 }, "INR", 1, 0, null, "draft"),
  H(24, 10, "P", 6, 2, { d: 45 }, "USD", 1, 0, null, ""),
  H(25, 1, "U", 3, 3, { start: "2026-11-10" }, "INR", 1, 0, "GROW5", ""),
  H(26, 4, "P", 2, 2, { start: "2026-10-15" }, "INR", 1, 0, null, ""),
  H(27, 3, "P", 3, 0, { d: 0 }, "INR", 1, 0, null, ""),
  H(28, 7, "P", 3, 0, { d: 3 }, "INR", 1, 0, null, ""),
  H(29, 5, "P", 2, 0, { d: -8 }, "INR", 1, 0, null, ""),
  // Two hires paid in one order: one from a college drive, one not (the order's channel is Mixed).
  { ...H(30, 6, "P", 3, 1, { d: 8 }, "INR", 1, 1, null, ""), group: "mixed" },
  { ...H(31, 6, "P", 3, 1, { d: 8 }, "INR", 1, 0, null, ""), group: "mixed" },
  // Paid in full (the only way a promo code is accepted today: orderModeProblem refuses one on a monthly or post-paid order).
  H(32, 2, "U", 3, 3, { start: "2026-10-12" }, "INR", 1, 1, "HIRE15", ""),
  H(33, 6, "U", 2, 2, { start: "2026-10-19" }, "INR", 1, 0, "NOVSALE18", ""),
  H(34, 8, "U", 3, 3, { start: "2026-10-07" }, "INR", 1, 0, "WELCOME10", ""),
  H(35, 9, "U", 3, 3, { start: "2026-10-14" }, "USD", 1, 0, "WELCOME10", ""),
  H(36, 11, "U", 6, 6, { start: "2026-10-09" }, "INR", 1, 1, "DIWALI12", ""),
  H(37, 2, "U", 2, 2, { start: "2026-11-03" }, "INR", 1, 0, "LOYAL15", ""),
  H(38, 3, "U", 3, 3, { start: "2026-10-21" }, "INR", 1, 1, "CAMPUS20", ""),
  H(39, 4, "U", 3, 3, { start: "2026-10-26" }, "INR", 1, 0, "STIP20Q4", ""),
  H(40, 5, "U", 6, 6, { start: "2026-10-05" }, "INR", 1, 0, "PARTNER30", ""),
  H(41, 6, "U", 3, 3, { start: "2026-10-06" }, "INR", 1, 0, "FIRSTHIRE25", ""),
  H(42, 8, "U", 6, 6, { start: "2026-11-12" }, "INR", 1, 1, "EASYPAY6", ""),
  H(43, 11, "U", 3, 3, { start: "2026-10-28" }, "INR", 1, 0, "STIPEND5", ""),
  H(44, 10, "U", 3, 3, { start: "2026-11-02" }, "USD", 1, 0, "PAYEARLY10", ""),
  H(45, 4, "U", 2, 2, { start: "2026-10-15" }, "INR", 1, 0, "MONTHLY7", ""),
];

/** Interns who finished a 1-month internship and were then offered a full-time job (the PPO conversion). */
const PPO = [
  { n: 1, e: 1, cur: "INR", ctc: 600_000, promo: "CONVERT25", paid: "2026-12-01", drive: 0 },
  { n: 2, e: 2, cur: "INR", ctc: 900_000, promo: "PPO10", paid: "2026-11-25", drive: 1 },
  { n: 3, e: 9, cur: "USD", ctc: 60_000, promo: "FTE15", paid: "2026-11-28", drive: 0 },
];

/** Accepted offers waiting on the employer's payment (Pending). */
const PENDING = [
  { n: 1, e: 1, cur: "INR", months: 3, start: "2026-12-10", drive: 0, ft: null },
  { n: 2, e: 2, cur: "INR", months: 2, start: "2026-12-14", drive: 1, ft: null },
  { n: 3, e: 9, cur: "USD", months: 3, start: "2026-12-15", drive: 0, ft: null },
  { n: 4, e: 4, cur: "INR", months: 0, start: "2027-01-05", drive: 0, ft: 720_000 },
];

/** Findtern Pro purchases. */
const PRO = [
  { n: 1, e: 1, cur: "INR", paid: "2026-10-12", promo: null },
  { n: 2, e: 3, cur: "INR", paid: "2026-11-03", promo: "PRO20" },
  { n: 3, e: 9, cur: "USD", paid: "2026-10-25", promo: "PROEARLY10" },
  { n: 4, e: 5, cur: "INR", paid: "2026-11-24", promo: "PROTRIAL50" },
  { n: 5, e: 8, cur: "INR", paid: "2026-12-01", promo: "PRODEC15" },
  { n: 6, e: 10, cur: "USD", paid: "2026-11-18", promo: "PROYEAR30" },
];
const PRO_LIST = { INR: 1_180_000, USD: 10_000 };

/** Employer promo codes: code, description, product, percent, max uses, last day, active, employers it is limited to (empty = open). */
const PROMOS = [
  ["WELCOME10", "10% off a first hire", "hiring_fee", 10, 100, "2026-12-31", true, []],
  ["HIRE15", "15% off for Q4 hiring", "hiring_fee", 15, 50, "2026-12-31", true, []],
  ["CAMPUS20", "20% off for companies hiring from a drive", "hiring_fee", 20, 30, "2027-01-15", true, []],
  ["FIRSTHIRE25", "25% off the first hire", "hiring_fee", 25, 25, "2026-11-30", true, []],
  ["DIWALI12", "Diwali week offer", "hiring_fee", 12, 200, "2026-11-15", true, []],
  ["PARTNER30", "Partner companies only", "hiring_fee", 30, 5, "2027-03-31", true, [1, 3, 5]],
  ["SPRING8", "Spring hiring offer", "hiring_fee", 8, 100, "2027-02-28", false, []],
  ["NOVSALE18", "November sale", "hiring_fee", 18, 40, "2026-12-20", true, []],
  ["GROW5", "5% off any hire", "hiring_fee", 5, 1000, "2027-12-31", true, []],
  ["STIPEND5", "5% off stipend payments", "stipend", 5, 500, "2027-03-31", true, []],
  ["PAYEARLY10", "10% off when paid early", "stipend", 10, 100, "2026-12-31", true, []],
  ["MONTHLY7", "7% off monthly stipend", "stipend", 7, 60, "2026-11-30", true, []],
  ["LOYAL15", "For returning companies", "stipend", 15, 10, "2027-06-30", true, [2, 4, 6, 7]],
  ["STIP20Q4", "Q4 stipend offer (paused)", "stipend", 20, 20, "2026-12-31", false, []],
  ["EASYPAY6", "6% off stipends", "stipend", 6, 150, "2027-01-31", true, []],
  ["PPO10", "10% off a full-time conversion", "fulltime_conversion", 10, 50, "2027-03-31", true, []],
  ["FTE15", "15% off full-time hiring", "fulltime_conversion", 15, 20, "2026-12-31", true, []],
  ["CONVERT25", "Key accounts: 25% off conversion", "fulltime_conversion", 25, 5, "2027-02-28", true, [1, 2, 9]],
  ["FTCAMPUS1", "Campus full-time offer", "fulltime_conversion", 5, 100, "2026-10-31", true, []],
  ["PRO20", "20% off Findtern Pro", "pro", 20, 200, "2027-03-31", true, []],
  ["PROYEAR30", "30% off the first year", "pro", 30, 50, "2026-12-31", true, []],
  ["PROTRIAL50", "Half price Pro for pilot companies", "pro", 50, 10, "2027-01-31", true, [5, 8, 10]],
  ["PRODEC15", "December Pro offer", "pro", 15, 100, "2026-12-10", true, []],
  ["PROEARLY10", "Early bird Pro", "pro", 10, 100, "2026-10-31", true, []],
  ["PROLEGACY25", "Old Pro offer (switched off)", "pro", 25, 30, "2027-01-31", false, []],
];

/* ───────────────────────────────── builders ───────────────────────────────── */

const pad = (n, w = 2) => String(n).padStart(w, "0");
const empId = (e) => `seedeb_emp_${pad(e)}`;
const projId = (e) => `seedeb_proj_${pad(e)}`;
const propId = (key) => `seedeb_prop_${key}`;
const userId = (i) => `seedeb_user_${pad(i)}`;

class J {
  constructor(v) {
    this.v = v;
  }
}
async function ins(c, table, row) {
  const keys = Object.keys(row);
  const vals = keys.map((k) => (row[k] instanceof J ? JSON.stringify(row[k].v) : row[k]));
  const ph = keys.map((k, i) => (row[k] instanceof J ? `$${i + 1}::jsonb` : `$${i + 1}`));
  await c.query(`insert into ${table} (${keys.join(", ")}) values (${ph.join(", ")})`, vals);
}

function offerDetails(h, start, drive) {
  const usd = h.cur === "USD";
  const usdMonthly = [300, 350, 400, 450][h.n % 4];
  const hourly = usd ? Math.round((usdMonthly / 168) * 100) / 100 : [120, 150, 180, 200][h.n % 4];
  const listMonthly = usd ? usdMonthly : hourly * 168;
  const monthly = drive ? Math.round(listMonthly * 0.85) : listMonthly;
  const feeMajor = h.fee ? STD_FEE_MAJOR[h.cur] : 0;
  return {
    monthlyMajor: monthly,
    detail: {
      jd: "<p>Own a small slice of the product. Weekly demos.</p>",
      mode: "remote",
      laptop: "candidate",
      shiftTo: "18:00",
      currency: h.cur,
      duration: `${h.months}m`,
      location: "Remote",
      timezone: usd ? "America/Los_Angeles" : "Asia/Kolkata",
      roleTitle: ROLE[h.e - 1],
      shiftFrom: "09:00",
      startDate: start,
      hourlyRate: drive ? Math.round((hourly * 0.85) * 100) / 100 : hourly,
      totalPrice: monthly * h.months + feeMajor,
      monthlyHours: 168,
      monthlyAmount: monthly,
      weeklySchedule: "mon_fri",
      workFromHomeDays: 0,
      paidLeavesPerMonth: 1,
      workFromOfficeDays: 0,
      perHireCharge: feeMajor,
      perHireListCharge: STD_FEE_MAJOR[h.cur],
      candidateScore: 7.5,
      internStipendMonthly: usd ? monthly * 50 : Math.round(monthly / 2),
      ...(drive ? { driveDiscountPercent: 15, listMonthlyAmount: listMonthly } : {}),
    },
  };
}

function entriesFor(start, end, upTo) {
  const out = [];
  for (let d = start; d <= end && d <= upTo; d = addDays(d, 1)) {
    const dow = new Date(dayMs(d)).getUTCDay();
    const off = dow === 0 || dow === 6;
    out.push({ date: d, note: "", hours: off ? 0 : 8, status: off ? "Fixed off" : "Present", internStatus: off ? "Fixed off" : "Present" });
  }
  return out;
}

/** The engagement's periods (lib/employer-timesheets.ts engagementPeriods). */
function periodsOf(start, months) {
  const contractEnd = addDays(addMonths(start, months), -1);
  const out = [];
  for (let k = 0; k < months; k++) {
    const s = addMonths(start, k);
    if (s > contractEnd) break;
    const e = addDays(addMonths(start, k + 1), -1);
    out.push({ start: s, end: e > contractEnd ? contractEnd : e });
  }
  return out;
}

function subMonths(day, k) {
  const [y, m, dd] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 - k + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 - k, Math.min(dd, last)));
}

function resolveHire(h) {
  const w = h.when;
  let start;
  if (w.start) start = w.start;
  else if (w.d !== undefined) {
    // Post-paid: month k = p + 1 is due today + d, so the intern's pay day is two days after it.
    const k = h.p + 1;
    start = subMonths(addDays(TODAY, w.d + 2), k);
    if (addMonths(start, k) !== addDays(TODAY, w.d + 2)) throw new Error(`H${h.n}: no start day gives that due date`);
  } else {
    start = subMonths(w.due, h.p);
    if (addMonths(start, h.p) !== w.due) throw new Error(`H${h.n}: no start day gives that due date`);
  }
  if (start < "2026-10-01") throw new Error(`H${h.n}: start ${start} is before Oct 2026`);
  return { ...h, start };
}

/** The orders of one hire, oldest first: [{ day, kind: 'first' | 'due', k }]. */
function ordersOfHire(h) {
  const first = maxDay("2026-10-01", addDays(h.start, -2));
  const out = [{ day: first, kind: "first", k: 1 }];
  if (h.plan === "U") return out;
  for (let k = 2; k <= h.p; k++) {
    let day;
    if (h.plan === "M") day = addMonths(h.start, k - 1);
    else {
      const { employerDueOn, payableFrom } = monthDates(h.start, k);
      day = addDays(employerDueOn, -3);
      if (day < payableFrom) day = payableFrom;
      if (day > addDays(TODAY, -1)) day = addDays(TODAY, -1);
      if (day < payableFrom) throw new Error(`H${h.n}: month ${k} cannot be paid before ${payableFrom}`);
    }
    if (day > TODAY) throw new Error(`H${h.n}: month ${k} would be paid in the future`);
    out.push({ day, kind: "due", k });
  }
  return out;
}

/* ──────────────────────────────── the seed ──────────────────────────────── */

async function wipe(c) {
  // Children first; every delete is keyed on this seed's own id prefix or tag.
  await c.query("delete from promo_code_usages where promo_code_id like 'seedeb\\_%'");
  await c.query("delete from promo_code_employers where promo_code_id like 'seedeb\\_%'");
  await c.query("delete from promo_codes where id like 'seedeb\\_%'");
  await c.query("delete from notifications where data->>'seed' = $1", [SEED]);
  await c.query("delete from timesheets where id like 'seedeb\\_%'");
  await c.query("delete from employer_payment_proposals where payment_id like 'seedeb\\_%'");
  await c.query("delete from employer_payments where id like 'seedeb\\_%'");
  await c.query("delete from proposals where id like 'seedeb\\_%'");
  await c.query("delete from projects where id like 'seedeb\\_%'");
  await c.query("delete from intern_onboarding where user_id like 'seedeb\\_%'");
  await c.query("delete from users where id like 'seedeb\\_%'");
  await c.query("delete from employers where id like 'seedeb\\_%'");
}

async function seed(c) {
  const [drive] = (await c.query("select id from college_drives order by created_at limit 1")).rows;
  if (!drive) throw new Error("No college drive exists locally to hang the drive-channel hires on.");
  const driveId = drive.id;
  const PASSWORD = "!seed-not-a-login";
  const created = "2026-09-20T05:30:00.000Z";

  /* employers + one project each */
  for (const [i, [company, contact, city, state, country, pin, gstin, cur]] of EMPLOYERS.entries()) {
    const e = i + 1;
    await ins(c, "employers", {
      id: empId(e),
      name: contact,
      company_name: company,
      company_email: `billing${pad(e)}@seed-emp-billing.invalid`,
      email_verified: true,
      country_code: cur === "USD" ? (country === "United States" ? "+1" : "+44") : "+91",
      phone_number: `918000${pad(e, 4)}`,
      password: PASSWORD,
      agreed_to_terms: true,
      country,
      city,
      state,
      billing_pincode: pin,
      gst_number: gstin,
      primary_contact_name: contact,
      primary_contact_role: "Hiring manager",
      setup_completed: true,
      onboarding_completed: true,
      is_active: true,
      created_at: created,
    });
    await ins(c, "projects", {
      id: projId(e),
      employer_id: empId(e),
      project_name: ROLE[i],
      skills: new J(["Communication", "Research", "Excel"]),
      scope_of_work: "Work with the team on a real deliverable each week.",
      location_type: "remote",
      status: "active",
      published_at: created,
      created_at: created,
      updated_at: created,
    });
  }
  const employer = (e) => {
    const [company, , city, state, country, pin, gstin] = EMPLOYERS[e - 1];
    return { name: company, email: `billing${pad(e)}@seed-emp-billing.invalid`, gstin, city, state, country, pincode: pin };
  };

  /* interns: 31 stipend hires + 3 PPO + 4 pending */
  const nUsers = HIRES.length + PPO.length + PENDING.length;
  const users = [];
  for (let i = 1; i <= nUsers; i++) {
    const first = FIRST[(i - 1) % FIRST.length];
    const last = LAST[(i * 7 + 3) % LAST.length];
    users.push(userId(i));
    await ins(c, "users", {
      id: userId(i),
      first_name: first,
      last_name: last,
      email: `${first}.${last}.${i}@seed-emp-billing.invalid`.toLowerCase(),
      email_verified: true,
      is_active: true,
      country_code: "+91",
      phone_number: `917000${pad(i, 4)}`,
      password: PASSWORD,
      agreed_to_terms: true,
      role: "intern",
      profile_visibility: "live",
      created_at: created,
    });
    await ins(c, "intern_onboarding", {
      id: `seedeb_ob_${pad(i)}`,
      user_id: userId(i),
      state: ["Rajasthan", "Karnataka", "Maharashtra", "Delhi", "Tamil Nadu"][i % 5],
      city: ["Jaipur", "Bengaluru", "Pune", "New Delhi", "Chennai"][i % 5],
      pin_code: ["302001", "560001", "411001", "110001", "600001"][i % 5],
      bio: "Final-year student looking for a hands-on internship.",
      skills: new J(["Communication", "Excel", "Research"]),
      has_laptop: true,
      ai_score_live_at: "2026-09-25T05:30:00.000Z",
      created_at: created,
      updated_at: created,
    });
  }

  /* promo codes (ids seedeb_promo_NN), limited-to lists, and a place to count real redemptions */
  const promo = new Map();
  for (const [i, [code, description, product, pct, max, until, active, only]] of PROMOS.entries()) {
    const id = `seedeb_promo_${pad(i + 1)}`;
    promo.set(code, { id, code, product, pct, max, until, active, only, uses: [] });
    await ins(c, "promo_codes", {
      id,
      code,
      description,
      discount_type: "percentage",
      discount_value: pct,
      max_usages: max,
      used_count: 0,
      valid_from: "2026-09-25T05:30:00.000Z",
      valid_until: istEnd(until),
      is_active: active,
      applies_to: "employer",
      reusable: false,
      product,
      created_at: "2026-09-25T05:30:00.000Z",
      updated_at: "2026-09-25T05:30:00.000Z",
    });
    for (const e of only) await ins(c, "promo_code_employers", { promo_code_id: id, employer_id: empId(e), created_at: "2026-09-25T05:30:00.000Z" });
  }

  /* orders, in paid order so the invoice numbers run in date order */
  const orders = []; // { day, minute, e, cur, amountMinor, raw (without buyer), proposalIds, promo:{code,discountMinor}|null }
  const proposalRows = []; // inserted after the loop (the orders need their ids)
  const sheets = [];
  let idx = 0;

  const addOrder = (o) => orders.push({ ...o, minute: (idx++ * 7) % 55 });
  const promoFor = (code, e, feeMinor, listMinor, day) => {
    if (!code) return null;
    const p = promo.get(code);
    if (!p) throw new Error(`Unknown promo ${code}`);
    if (p.only.length && !p.only.includes(e)) throw new Error(`${code} is not open to employer ${e}`);
    if (p.uses.some((u) => u.e === e)) throw new Error(`${code} already used by employer ${e}`);
    if (day > p.until) throw new Error(`${code} had expired on ${day}`);
    if (p.uses.length >= p.max) throw new Error(`${code} is out of uses`);
    const discountMinor = Math.round((p.pct / 100) * Math.max(0, listMinor - feeMinor));
    return { code, discountMinor };
  };

  const hires = HIRES.map(resolveHire);
  const mixed = hires.filter((h) => h.group === "mixed");
  for (const [i, h] of hires.entries()) {
    const id = propId(`h${pad(h.n)}`);
    const drive1 = h.drive === 1;
    const { detail, monthlyMajor } = offerDetails(h, h.start, drive1);
    const M = Math.round(monthlyMajor * 100);
    const F = h.fee ? FEE[h.cur] : 0;
    const ords = ordersOfHire(h);
    proposalRows.push({
      id,
      employer_id: empId(h.e),
      intern_id: users[i],
      project_id: projId(h.e),
      flow_type: "direct",
      status: "hired",
      currency: h.cur,
      offer_details: new J(detail),
      ai_ratings: new J({}),
      skills: new J([]),
      hired_at: atIst(ords[0].day, 11, 0),
      drive_id: drive1 ? driveId : null,
      pricing_tier: drive1 ? "virtual_drive" : "standard",
      discount_percent: drive1 ? 15 : 0,
      created_at: atIst(addDays(ords[0].day, -6), 10, 0),
      updated_at: atIst(ords[0].day, 11, 0),
    });
    const common = { e: h.e, cur: h.cur };
    if (h.plan === "U") {
      const engagement = M * h.months;
      const upfrontDisc = h.months >= 3 ? Math.round(engagement * 0.1) : 0;
      const list = F + engagement - upfrontDisc;
      const pr = promoFor(h.promo, h.e, F, list, ords[0].day);
      addOrder({ ...common, day: ords[0].day, id, ids: [id], listMinor: list, promoApplied: pr, notes: { paymentMode: "total", dueProposalIds: [], perHireFeeMinor: { [id]: F }, ...(upfrontDisc ? { upfrontDiscountMinor: { [id]: upfrontDisc } } : {}), firstMonthProposalIds: [], dueMonths: {} } });
      continue;
    }
    for (const o of ords) {
      if (o.kind === "first") {
        if (h.group === "mixed") {
          if (h === mixed[0]) {
            const ids = mixed.map((m) => propId(`h${pad(m.n)}`));
            const fees = Object.fromEntries(ids.map((x) => [x, F]));
            const list = mixed.reduce((sum, m) => sum + F + Math.round(offerDetails(m, m.start, m.drive === 1).monthlyMajor * 100), 0);
            addOrder({ ...common, day: o.day, id, ids, listMinor: list, promoApplied: null, notes: { paymentMode: "hiring_fee", dueProposalIds: [], perHireFeeMinor: fees, firstMonthProposalIds: ids, dueMonths: {} } });
          }
          continue;
        }
        const feeOnly = h.plan === "P" && h.p === 0;
        const list = feeOnly ? F : F + M;
        const pr = promoFor(h.promo, h.e, F, list, o.day);
        const mode = h.plan === "P" ? "hiring_fee" : "monthly";
        addOrder({ ...common, day: o.day, id, ids: [id], listMinor: list, promoApplied: pr, notes: { paymentMode: mode, dueProposalIds: [], perHireFeeMinor: { [id]: F }, firstMonthProposalIds: h.plan === "P" && !feeOnly ? [id] : [], dueMonths: {} } });
      } else {
        // A later month is a "monthly" order whatever plan the hire is on (order-mode.ts: "a due month is monthly whatever was asked"), with the month in dueProposalIds.
        addOrder({ ...common, day: o.day, id, ids: [id], listMinor: M, promoApplied: null, notes: { paymentMode: "monthly", dueProposalIds: [id], perHireFeeMinor: {}, firstMonthProposalIds: [], dueMonths: { [id]: o.k } } });
      }
    }

    /* timesheets: finished periods approved, the running one as the spec says */
    if (h.ts) {
      for (const [k, per] of periodsOf(h.start, h.months).entries()) {
        if (per.start > TODAY) break;
        const finished = per.end < TODAY;
        const status = finished ? "approved" : h.ts;
        const submittedDay = finished ? addDays(per.end, 1) : addDays(TODAY, -1);
        sheets.push({
          id: `seedeb_ts_${pad(h.n)}_${k + 1}`,
          proposal_id: id,
          employer_id: empId(h.e),
          intern_id: users[i],
          period_start: istStart(per.start),
          period_end: istEnd(per.end),
          status,
          entries: new J(entriesFor(per.start, per.end, finished ? per.end : addDays(TODAY, -1))),
          submitted_at: status === "draft" ? null : atIst(submittedDay, 18, 0),
          approved_at: status === "approved" ? atIst(addDays(submittedDay, 1), 12, 0) : null,
          created_at: istStart(per.start),
          updated_at: atIst(finished ? addDays(submittedDay, 1) : TODAY, 9, 0),
        });
      }
    }
  }

  /* PPO: a finished 1-month internship (paid in its first order), then a full-time offer paid for */
  const base = HIRES.length;
  for (const [j, p] of PPO.entries()) {
    const i = base + j;
    const start = "2026-10-06";
    const h = { n: 100 + p.n, e: p.e, cur: p.cur, months: 1, fee: 1 };
    const { detail, monthlyMajor } = offerDetails(h, start, false);
    const M = Math.round(monthlyMajor * 100);
    const F = FEE[p.cur];
    const internId = propId(`ppo${p.n}`);
    const first = addDays(start, -2);
    proposalRows.push({
      id: internId, employer_id: empId(p.e), intern_id: users[i], project_id: projId(p.e), flow_type: "direct", status: "completed", currency: p.cur,
      offer_details: new J(detail), ai_ratings: new J({}), skills: new J([]), hired_at: atIst(first, 11, 0), drive_id: null, pricing_tier: "standard", discount_percent: 0,
      created_at: atIst(addDays(first, -6), 10, 0), updated_at: atIst("2026-11-06", 11, 0),
    });
    addOrder({ e: p.e, cur: p.cur, day: first, id: internId, ids: [internId], listMinor: F + M, promoApplied: null, notes: { paymentMode: "hiring_fee", dueProposalIds: [], perHireFeeMinor: { [internId]: F }, firstMonthProposalIds: [internId], dueMonths: {} } });
    // The full-time conversion.
    const ftId = propId(`ft${p.n}`);
    const rate = p.drive ? 0.01 : 0.0833;
    const feeMinor = Math.max(0, Math.round((p.ctc * 100 * rate) / 100) * 100);
    const pr = promoFor(p.promo, p.e, 0, feeMinor, p.paid);
    const ftDrive = p.drive === 1;
    proposalRows.push({
      id: ftId, employer_id: empId(p.e), intern_id: users[i], project_id: projId(p.e), flow_type: "direct", status: "hired", currency: p.cur,
      offer_details: new J({
        currency: p.cur,
        fullTimeOffer: {
          jobTitle: ROLE[p.e - 1].replace(" Intern", ""), jobMode: "onsite", jobLocationCity: EMPLOYERS[p.e - 1][2], jobLocationState: EMPLOYERS[p.e - 1][3],
          timezone: p.cur === "USD" ? "America/Los_Angeles" : "Asia/Kolkata", shiftFrom: "09:30", shiftTo: "18:30", ctcCurrency: p.cur, annualCtc: p.ctc,
          startDate: addDays(p.paid, 21), createdAt: atIst(addDays(p.paid, -4), 10, 0), ...(ftDrive ? { driveId, feeRate: 0.01 } : {}),
        },
      }),
      ai_ratings: new J({}), skills: new J([]), hired_at: atIst(p.paid, 11, 0), drive_id: ftDrive ? driveId : null,
      pricing_tier: ftDrive ? "virtual_drive" : "standard", discount_percent: ftDrive ? 15 : 0, ppo_fee_percent: ftDrive ? "1.00" : "8.33",
      created_at: atIst(addDays(p.paid, -4), 10, 0), updated_at: atIst(p.paid, 11, 0),
    });
    addOrder({ e: p.e, cur: p.cur, day: p.paid, id: ftId, ids: [ftId], listMinor: feeMinor, promoApplied: pr, notes: { paymentMode: "total", dueProposalIds: [], perHireFeeMinor: { [ftId]: 0 }, firstMonthProposalIds: [], dueMonths: {} } });
  }

  /* Findtern Pro */
  for (const s of PRO) {
    const list = PRO_LIST[s.cur];
    const pr = promoFor(s.promo, s.e, 0, list, s.paid);
    addOrder({ e: s.e, cur: s.cur, day: s.paid, id: `pro${s.n}`, ids: [], listMinor: list, promoApplied: pr, pro: true, notes: { purpose: "employer_subscription", periodDays: 365 } });
  }

  /* pending: accepted, not paid */
  for (const [j, a] of PENDING.entries()) {
    const i = base + PPO.length + j;
    const id = propId(`acc${a.n}`);
    let detail;
    if (a.ft) {
      detail = { currency: a.cur, fullTimeOffer: { jobTitle: "Associate", jobMode: "onsite", jobLocationCity: EMPLOYERS[a.e - 1][2], jobLocationState: EMPLOYERS[a.e - 1][3], timezone: "Asia/Kolkata", shiftFrom: "09:30", shiftTo: "18:30", ctcCurrency: a.cur, annualCtc: a.ft, startDate: a.start, createdAt: atIst("2026-11-26", 10, 0) } };
    } else {
      const h = { n: 200 + a.n, e: a.e, cur: a.cur, months: a.months, fee: 1 };
      detail = offerDetails(h, a.start, a.drive === 1).detail;
      detail.candidateScore = 5; // a standard-band score pays the hiring fee under the default setting
    }
    proposalRows.push({
      id, employer_id: empId(a.e), intern_id: users[i], project_id: projId(a.e), flow_type: "direct", status: "accepted", currency: a.cur, offer_details: new J(detail),
      ai_ratings: new J({}), skills: new J([]), hired_at: null, drive_id: a.drive === 1 ? driveId : null, pricing_tier: a.drive === 1 ? "virtual_drive" : "standard",
      discount_percent: a.drive === 1 ? 15 : 0, created_at: atIst("2026-11-25", 10, 0), updated_at: atIst(addDays(TODAY, -(j + 1)), 15, 0),
    });
  }

  /* insert proposals, then the orders in paid order with their invoice numbers */
  for (const r of proposalRows) await ins(c, "proposals", r);
  orders.sort((a, b) => (a.day + String(a.minute).padStart(2, "0")).localeCompare(b.day + String(b.minute).padStart(2, "0")));
  let seq = 900;
  for (const [i, o] of orders.entries()) {
    const n = i + 1;
    const orderId = `seb_${pad(n, 3)}`;
    const rowId = `seedeb_pay_${pad(n, 3)}`;
    const dis = o.promoApplied?.discountMinor ?? 0;
    const amount = o.listMinor - dis;
    const paidAt = atIst(o.day, 11, o.minute);
    const ddmmyy = o.day.slice(8, 10) + o.day.slice(5, 7) + o.day.slice(2, 4);
    const emp = employer(o.e);
    const raw = {
      seed: SEED,
      ...(o.pro ? { kind: "employer_subscription", periodDays: 365, currency: o.cur } : {}),
      notes: {
        employerId: empId(o.e),
        purpose: o.pro ? "employer_subscription" : "employer_checkout",
        proposalIds: o.ids,
        ...o.notes,
        computedAmountMinor: amount,
        listAmountMinor: o.listMinor,
        discountAmountMinor: dis,
      },
      ...(o.promoApplied ? { promo: { promoCode: o.promoApplied.code, discountMinor: dis } } : {}),
      invoiceBuyer: { name: emp.name, email: emp.email, gstin: emp.gstin, city: emp.city, state: emp.state, country: emp.country, pincode: emp.pincode },
    };
    await ins(c, "employer_payments", {
      id: rowId,
      employer_id: empId(o.e),
      gateway: "razorpay",
      order_id: orderId,
      payment_id: `pay_seedeb${pad(n, 3)}`,
      amount_minor: amount,
      currency: o.cur,
      status: "paid",
      raw: new J(raw),
      paid_at: paidAt,
      invoice_number: `${ddmmyy}-${++seq}`,
      created_at: new Date(Date.parse(paidAt) - 20 * 60_000).toISOString(),
      updated_at: paidAt,
    });
    for (const pid of [...new Set(o.ids)]) await ins(c, "employer_payment_proposals", { payment_id: rowId, proposal_id: pid, created_at: paidAt });
    if (o.promoApplied) {
      const p = promo.get(o.promoApplied.code);
      p.uses.push({ e: o.e });
      await ins(c, "promo_code_usages", { id: `seedeb_use_${pad(n, 3)}`, promo_code_id: p.id, user_id: empId(o.e), order_id: orderId, discount_applied_minor: dis, single_use: true, created_at: paidAt });
    }
  }
  for (const p of promo.values()) await c.query("update promo_codes set used_count = $2 where id = $1", [p.id, p.uses.length]);

  for (const s of sheets) await ins(c, "timesheets", s);

  /* a few past nudges to employers (Master data's "last nudge") */
  const nudges = [
    [1, addDays(TODAY, -14), "Payment reminder", "A stipend payment is due. Pay it from Billing to keep your intern's payout on time."],
    [1, addDays(TODAY, -8), "Payment reminder", "A stipend payment is overdue. Please pay it from Billing."],
    [3, addDays(TODAY, -4), "Payment reminder", "A stipend payment is overdue. Please pay it from Billing."],
    [4, addDays(TODAY, -2), "Payment reminder", "A stipend payment is due. Pay it from Billing to keep your intern's payout on time."],
    [5, addDays(TODAY, -1), "Payment reminder", "A stipend payment is overdue. Please pay it from Billing."],
  ];
  for (const [k, [e, day, title, message]] of nudges.entries()) {
    await ins(c, "notifications", {
      id: `seedeb_nudge_${pad(k + 1)}`,
      recipient_type: "employer",
      recipient_id: empId(e),
      type: "nudge",
      title,
      message,
      data: new J({ seed: SEED, source: "master-data" }),
      dedupe_key: `seedeb-nudge-${k + 1}`,
      is_read: k < 2,
      read_at: k < 2 ? atIst(day, 20, 0) : null,
      created_at: atIst(day, 12, 15),
    });
  }
}

/* ─────────────────────────────── the counts (plain SQL) ─────────────────────────────── */

const STIPEND_SQL = `
with hires as (
  select p.id, (p.offer_details->>'startDate')::date as start, regexp_replace(p.offer_details->>'duration','m','')::int as months
  from proposals p where p.id like 'seedeb\\_%' and p.status = 'hired' and not (p.offer_details ? 'fullTimeOffer')
), paid as (
  select e.paid_at, e.raw->'notes' n from employer_payments e where e.id like 'seedeb\\_%' and e.status = 'paid'
), plan as (
  select h.*, (select case n->>'paymentMode' when 'hiring_fee' then 'postpaid' when 'monthly' then 'monthly' else 'upfront' end
               from paid where n->'proposalIds' ? h.id order by paid_at limit 1) as plan
  from hires h
), mp as (
  select pl.*, case pl.plan
      when 'postpaid' then (select count(*) from paid where n->'dueProposalIds' ? pl.id or (n->>'paymentMode' = 'hiring_fee' and n->'firstMonthProposalIds' ? pl.id))
      when 'monthly' then (select count(*) from paid where n->'proposalIds' ? pl.id)
      else pl.months end as paid_months
  from plan pl
), due as (
  select m.*, case m.plan
      when 'postpaid' then (m.start + (m.paid_months + 1) * interval '1 month' - interval '2 days')::date
      when 'monthly' then (m.start + m.paid_months * interval '1 month')::date end as next_due
  from mp m
)
select case when paid_months >= months then '5 Fully paid (nothing due)'
            when next_due < $1::date then '1 Overdue'
            when next_due = $1::date then '2 Due today'
            when next_due <= $1::date + 7 then '3 Due this week'
            else '4 Upcoming' end as bucket,
       count(*)::int as hires,
       count(*) filter (where plan = 'postpaid')::int as post_paid,
       count(*) filter (where plan = 'monthly')::int as monthly,
       count(*) filter (where plan = 'upfront')::int as paid_in_full,
       count(*) filter (where (select currency from proposals where id = due.id) = 'USD')::int as usd
from due group by 1 order by 1`;

const INVOICE_SQL = `
with o as (
  select e.*, e.raw->'notes' n,
    (select array_agg(pr.id) from employer_payment_proposals l join proposals pr on pr.id = l.proposal_id where l.payment_id = e.id) as pids
  from employer_payments e where e.id like 'seedeb\\_%' and e.status = 'paid'
)
select
  case when raw->>'kind' = 'employer_subscription' then 'Findtern Pro'
       when exists (select 1 from proposals pr where pr.id = any(pids) and pr.offer_details ? 'fullTimeOffer') then 'Full-time conversion'
       when jsonb_array_length(n->'dueProposalIds') > 0 then 'Monthly stipend'
       when n->>'paymentMode' = 'hiring_fee' and jsonb_array_length(n->'firstMonthProposalIds') = 0 then 'Hiring fee only'
       when n->>'paymentMode' in ('hiring_fee','monthly') then 'Hiring fee + Month 1'
       else 'Paid in full' end as category,
  count(*)::int as orders,
  count(*) filter (where raw ? 'promo')::int as with_promo,
  count(*) filter (where currency = 'USD')::int as usd,
  count(*) filter (where currency = 'INR' and raw->'invoiceBuyer'->>'state' = 'Rajasthan')::int as cgst_sgst,
  count(*) filter (where currency = 'INR' and raw->'invoiceBuyer'->>'state' <> 'Rajasthan')::int as igst
from o group by 1 order by 1`;

const CHANNEL_SQL = `
select channel, count(*)::int as orders from (
  select e.id, case when raw->>'kind' = 'employer_subscription' then 'n/a (Pro)'
    when bool_and(pr.drive_id is not null) then 'Drive' when bool_or(pr.drive_id is not null) then 'Mixed' else 'Normal' end as channel
  from employer_payments e
  left join employer_payment_proposals l on l.payment_id = e.id left join proposals pr on pr.id = l.proposal_id
  where e.id like 'seedeb\\_%' and e.status = 'paid' group by e.id, e.raw
) t group by 1 order by 1`;

const PENDING_SQL = `
select count(*)::int as pending_offers,
  count(*) filter (where currency = 'USD')::int as usd, count(*) filter (where offer_details ? 'fullTimeOffer')::int as full_time, count(*) filter (where drive_id is not null)::int as drive
from proposals p where p.id like 'seedeb\\_%' and p.status = 'accepted' and p.hired_at is null
  and not coalesce(left(p.offer_details->>'startDate', 10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and left(p.offer_details->>'startDate', 10) <= $1, false)`;

const PROMO_SQL = `
select p.product, count(*)::int as codes,
  count(*) filter (where p.is_active and p.valid_until >= $1::timestamp)::int as active,
  count(*) filter (where not p.is_active)::int as inactive,
  count(*) filter (where p.is_active and p.valid_until < $1::timestamp)::int as expired,
  count(*) filter (where exists (select 1 from promo_code_employers x where x.promo_code_id = p.id))::int as limited_to_employers,
  count(*) filter (where (select count(*) from promo_code_usages u where u.promo_code_id = p.id) > 0)::int as used_at_least_once,
  coalesce(sum((select count(*) from promo_code_usages u where u.promo_code_id = p.id)), 0)::int as redemptions
from promo_codes p where p.id like 'seedeb\\_%' group by rollup(p.product) order by p.product nulls last`;

const TOTALS_SQL = `
select 'employers' t, count(*)::int n from employers where id like 'seedeb\\_%'
union all select 'users', count(*)::int from users where id like 'seedeb\\_%'
union all select 'intern_onboarding', count(*)::int from intern_onboarding where user_id like 'seedeb\\_%'
union all select 'projects', count(*)::int from projects where id like 'seedeb\\_%'
union all select 'proposals', count(*)::int from proposals where id like 'seedeb\\_%'
union all select 'employer_payments', count(*)::int from employer_payments where id like 'seedeb\\_%'
union all select 'employer_payment_proposals', count(*)::int from employer_payment_proposals where payment_id like 'seedeb\\_%'
union all select 'timesheets', count(*)::int from timesheets where id like 'seedeb\\_%'
union all select 'nudges (notifications)', count(*)::int from notifications where data->>'seed' = '${SEED}'
union all select 'promo_codes', count(*)::int from promo_codes where id like 'seedeb\\_%'
union all select 'promo_code_employers', count(*)::int from promo_code_employers where promo_code_id like 'seedeb\\_%'
union all select 'promo_code_usages', count(*)::int from promo_code_usages where promo_code_id like 'seedeb\\_%'`;

const OTHERS_SQL = `
select 'refund-qa-dec4 payments' t, count(*)::int n from employer_payments where raw->>'seed' = 'refund-qa-dec4'
union all select 'all other employer_payments', count(*)::int from employer_payments where id not like 'seedeb\\_%'
union all select 'all other proposals', count(*)::int from proposals where id not like 'seedeb\\_%'
union all select 'all other promo_codes', count(*)::int from promo_codes where id not like 'seedeb\\_%'`;

async function printCounts(c) {
  const show = async (title, sql, params = []) => {
    console.log(`\n${title}`);
    console.table((await c.query(sql, params)).rows);
  };
  console.log(`Counts as of ${TODAY} (IST)`);
  await show("Rows this seed owns", TOTALS_SQL);
  await show("Rows it does not own (must not change between runs)", OTHERS_SQL);
  await show("Employers > Stipend: hires by due bucket", STIPEND_SQL, [TODAY]);
  await show("Employers > Invoices: paid orders by category", INVOICE_SQL);
  await show("Employers > Invoices: paid orders by channel", CHANNEL_SQL);
  await show("Employers > Invoices: accepted offers not paid (Pending)", PENDING_SQL, [TODAY]);
  await show("Employers > Promo codes: by product (last row = all)", PROMO_SQL, [istEnd(TODAY)]);
}

/* ──────────────────────────────────── main ──────────────────────────────────── */

const pg = loadPg();
const client = new pg.Client({ connectionString: connectionUrl() });
await client.connect();
try {
  // The URL host was checked above; this confirms the server really is the expected database.
  const [who] = (await client.query("select current_database() as db")).rows;
  if (who.db !== DB_NAME) throw new Error("Refused: connected to an unexpected database.");
  if (process.argv.includes("--counts")) {
    await printCounts(client);
  } else {
    await client.query("begin");
    try {
      await wipe(client);
      await seed(client);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback");
      throw err;
    }
    console.log("Seeded (its own rows deleted and recreated).");
    await printCounts(client);
  }
} catch (err) {
  console.error(`seed-emp-billing failed: ${err instanceof Error ? err.message : "unknown error"}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
