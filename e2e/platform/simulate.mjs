#!/usr/bin/env node
/**
 * The whole platform, lived: ~DAYS days of a real Findtern, acted out through the app's own routes on a LOCAL server
 * whose clock is wound back (e2e/platform/clock.cjs + sim-db.mjs) and stepped forward one day at a time.
 *
 * Students sign up on random days, join their college, finish profiles, pay (or use their college's seats), take the
 * AI interview, get approved or rejected; employers post projects, interview, send offers, pay, approve timesheets,
 * complete internships; admin scores, approves, pays stipends and bonuses, refunds; TPOs run drives and nudge. The
 * app's own crons run every simulated day. Every step after the account itself goes through a real route, so every
 * row is the app's own shape. Only accounts and profile forms are written as rows (signup needs a mailed OTP).
 *
 *   DATABASE_URL=postgresql://…@127.0.0.1:5435/<db> BASE=http://localhost:3797 SIM_CLOCK_FILE=… CRON_SECRET=… \
 *     node e2e/platform/simulate.mjs [--days=120] [--scale=1]
 *
 * LOCAL ONLY (loopback DATABASE_URL and BASE). Wipes accounts, activity and payments first. Password for every
 * seeded login: Findtern@2026. Errors from routes are logged to .sim/route-errors.log and counted; a step the app
 * refuses is simply not taken (as a real user would be stopped), unless it is one the simulation relies on.
 */
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { hash } from "@node-rs/argon2";
import pg from "pg";

import { draftFromRecord, emptyDraft, validateProfile } from "../../src/lib/onboarding.ts";
import { deriveDriveCode } from "../../src/lib/drives/code-derive.ts";
// The QA server's signing secret (e2e/lib/qa-server.mjs): a student reads the code from the logged email; this is the same code.
const QA_SIGNING_SECRET = "qa-signing-secret-0123456789-abcdefghijklmnop";

const DB_URL = process.env.DATABASE_URL;
const BASE = process.env.BASE ?? "http://localhost:3797";
const CLOCK = process.env.SIM_CLOCK_FILE;
const CRON = process.env.CRON_SECRET;
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL ?? "")) throw new Error("simulate: loopback DATABASE_URL only");
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error("simulate: local BASE only");
if (!CLOCK || !CRON) throw new Error("simulate: set SIM_CLOCK_FILE and CRON_SECRET (same as the server)");
const argv = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split("=")[1]) : d; };
const DAYS = argv("days", 120);
const SCALE = argv("scale", 1);
const PASSWORD = "Findtern@2026";
const TERMS_VERSION = "2026-11-06";
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
const CONFIG = JSON.parse(readFileSync(new URL("./staging-config.json", import.meta.url), "utf8"));
mkdirSync(".sim", { recursive: true });
const ERRLOG = ".sim/route-errors.log";
writeFileSync(ERRLOG, "");

/* ── randomness (seeded: the same world every run) ── */
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rand = mulberry32(20261203);
const chance = (p) => rand() < p;
const pick = (a) => a[Math.floor(rand() * a.length)];
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
const r1 = (v) => Math.round(v * 10) / 10;
const pad = (n, w = 3) => String(n).padStart(w, "0");

/* ── database + clock ── */
const db = new pg.Client({ connectionString: DB_URL, options: "-c TimeZone=UTC" });
await db.connect();
pg.types.setTypeParser(1114, (v) => new Date(`${v.replace(" ", "T")}Z`));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const one = async (s, p = []) => (await q(s, p))[0];
const REAL_START = Date.now();
let SIM = 0; // simulated epoch ms
const simIso = (ms = SIM) => new Date(ms).toISOString();
const istDate = (ms = SIM) => new Date(ms + 330 * MIN).toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nextWeekday = (iso) => { let d = iso; while ([0, 6].includes(weekday(d))) d = addDays(d, 1); return d; };

// Columns the database fills with now() on insert: those defaults are bound to the real clock, so each step moves
// what it just inserted back to the simulated moment (anything stamped after REAL_START is new).
const NOW_COLS = (await q(`SELECT table_name t, column_name c FROM information_schema.columns
  WHERE table_schema = 'public' AND column_default ILIKE '%now()%' AND data_type LIKE 'timestamp%'`)).map((r) => [r.t, r.c]);
const STAMP_SQL = (ts) => NOW_COLS.map(([t, c]) => `UPDATE "${t}" SET "${c}" = '${ts}' WHERE "${c}" >= '${new Date(REAL_START - MIN).toISOString()}'`).join(";\n");
async function setSim(ms) {
  SIM = ms;
  const off = ms - Date.now();
  writeFileSync(CLOCK, String(off));
  await q(`UPDATE simclock.cfg SET offset_ms = $1`, [off]);
  await new Promise((r) => setTimeout(r, 130)); // the server re-reads the clock file every 100 ms
}
const stamp = () => db.query(STAMP_SQL(simIso()));

/* ── HTTP as a real browser would ── */
const routeErrors = {};
function client(label, relogin) {
  const jar = new Map();
  const ip = `10.${int(1, 250)}.${int(0, 255)}.${int(1, 250)}`;
  const self = {
    label,
    async call(method, url, body, { quiet = false } = {}) {
      const headers = { origin: BASE, "x-forwarded-for": ip, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
      const csrf = jar.get("ft_csrf");
      if (csrf) headers["x-csrf-token"] = decodeURIComponent(csrf);
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await fetch(`${BASE}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
      for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
      if (res.status === 401 && relogin && !self.retrying && url !== self.loginUrl) {
        self.retrying = true; jar.clear();
        try { await relogin(self); } finally { self.retrying = false; }
        return self.call(method, url, body, { quiet });
      }
      const text = await res.text();
      let json = {}; try { json = JSON.parse(text); } catch { json = { text: text.slice(0, 200) }; }
      if (!res.ok && !quiet) {
        const key = `${method} ${url.replace(/[0-9a-f-]{36}/g, ":id")} ${res.status}`;
        routeErrors[key] = (routeErrors[key] ?? 0) + 1;
        appendFileSync(ERRLOG, `${istDate()} ${label} ${key} ${JSON.stringify(json).slice(0, 300)}\n`);
      }
      return { ok: res.ok, status: res.status, body: json };
    },
  };
  return self;
}
const LOGIN = { intern: "/api/auth/login", employer: "/api/auth/employer/login", admin: "/api/auth/admin/login", college: "/api/auth/college/login" };
const sessions = new Map();
async function as(kind, email) {
  let c = sessions.get(email);
  if (c && c.loggedAt > SIM - 5 * DAY) return c;
  const login = async (cl) => { const r = await cl.call("POST", LOGIN[kind], { email, password: PASSWORD }); if (!r.ok) throw new Error(`login ${email} ${r.status} ${JSON.stringify(r.body)}`); };
  c = client(`${kind}:${email}`, login);
  c.loginUrl = LOGIN[kind];
  await login(c);
  c.loggedAt = SIM;
  sessions.set(email, c);
  return c;
}
async function cron() {
  for (const path of ["/api/cron/tick", "/api/cron/proposal-expiry", "/api/cron/payment-reminders"]) {
    const r = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${CRON}` } });
    if (!r.ok) appendFileSync(ERRLOG, `${istDate()} cron ${path} ${r.status}\n`);
  }
}

/* ── the cast ── */
const FIRST = ["Aarav", "Diya", "Ishaan", "Tanvi", "Vikram", "Sneha", "Aditya", "Pooja", "Siddharth", "Ananya", "Rishi", "Kavya", "Varun", "Rhea", "Arnav", "Tara", "Kabir", "Meera", "Karan", "Ishita", "Nikhil", "Prerna", "Dhruv", "Isha", "Aryan", "Aishwarya", "Dev", "Neha", "Samarth", "Shruti", "Tushar", "Pallavi", "Gaurav", "Simran", "Rahul", "Nandini", "Harsh", "Avani", "Manish", "Bhavna", "Akash", "Swati", "Yash", "Divya", "Pranav", "Sanjana", "Reyansh", "Saanvi", "Myra", "Rudra", "Lakshya", "Anvi", "Parth", "Riya", "Om", "Kiara", "Vihaan", "Zoya", "Atharv", "Mahi"];
const LAST = ["Sharma", "Agarwal", "Jain", "Meena", "Rathore", "Choudhary", "Gupta", "Saini", "Shekhawat", "Mathur", "Verma", "Khandelwal", "Patel", "Iyer", "Reddy", "Nair", "Kulkarni", "Joshi", "Mehta", "Bansal", "Kapoor", "Mishra", "Pandey", "Saxena", "Bhatia", "Desai", "Trivedi", "Chauhan", "Rawat", "Sethi"];
const BRANCHES = ["CSE", "CSE", "CSE", "IT", "ECE", "ME", "AI & DS", "BBA", "B.Com"];
const DOMAINS = [
  ["Frontend", ["React", "TypeScript", "Tailwind CSS", "Next.js"]],
  ["Backend", ["Node.js", "PostgreSQL", "REST API", "Docker"]],
  ["Full Stack", ["React", "Node.js", "PostgreSQL", "GraphQL"]],
  ["UI/UX Design", ["Figma", "Design Systems", "User Research", "Prototyping"]],
  ["Data & ML", ["Python", "SQL", "Pandas", "Machine Learning"]],
  ["Marketing", ["Excel", "Market Research", "Content Writing", "Canva"]],
];
const EMPLOYERS = [
  { email: "hiring@northwind.test", company: "Northwind Labs", contact: "Arjun Mehta", city: "Bengaluru", state: "Karnataka", pin: "560001", appetite: 1.0 },
  { email: "talent@meridian.test", company: "Meridian Analytics", contact: "Nisha Rao", city: "Pune", state: "Maharashtra", pin: "411001", appetite: 0.9 },
  { email: "jobs@orchidfin.test", company: "Orchid Fintech", contact: "Rohit Shah", city: "Mumbai", state: "Maharashtra", pin: "400001", appetite: 0.8 },
  { email: "people@kestrel.test", company: "Kestrel Studio", contact: "Ira Sen", city: "Jaipur", state: "Rajasthan", pin: "302001", appetite: 0.7 },
  { email: "careers@bluepeak.test", company: "BluePeak Health", contact: "Sameer Kulkarni", city: "Hyderabad", state: "Telangana", pin: "500001", appetite: 0.6 },
  { email: "team@saffronai.test", company: "Saffron AI", contact: "Lavanya Iyer", city: "Chennai", state: "Tamil Nadu", pin: "600001", appetite: 0.6 },
  { email: "hr@tidewater.test", company: "Tidewater Logistics", contact: "Kunal Bose", city: "Kolkata", state: "West Bengal", pin: "700001", appetite: 0.4 },
  { email: "founders@quillstack.test", company: "Quillstack", contact: "Megha Arora", city: "Gurugram", state: "Haryana", pin: "122001", appetite: 0.3 },
];
const COLLEGE_SIZES = [60, 70, 50, 40].map((n) => Math.round(n * SCALE)); // in CONFIG.colleges order
const INDEPENDENT = Math.round(60 * SCALE);

/* ── 0. wipe and base world ── */
const KEEP = ["_ft_migrations", "platform_settings", "admin_roles", "colleges", "pricing_plans", "employer_terms", "intern_terms", "intern_non_disclosure_clauses"];
const START = Date.now() - (DAYS + 1) * DAY; // simulated day 0, about 09:00 IST
const dayStart = (d) => { const base = new Date(`${istDate(START + d * DAY)}T00:00:00+05:30`).getTime(); return base; };
await setSim(dayStart(0) + 9 * HOUR);
{
  const tables = (await q(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    AND table_name <> ALL($1) AND table_name NOT LIKE 'website\\_%'`, [KEEP])).map((r) => r.table_name);
  await q(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await q(`DELETE FROM platform_settings`);
  for (const s of CONFIG.settings) await q(`INSERT INTO platform_settings (key, value) VALUES ($1, $2)`, [s.key, JSON.stringify(s.value)]);
  // Staging's rate card: prices come from these rows, so the simulated amounts are staging's amounts.
  await q(`DELETE FROM pricing_plans`);
  for (const p of CONFIG.plans) {
    const cols = Object.keys(p);
    await q(`INSERT INTO pricing_plans (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
      cols.map((k) => (Array.isArray(p[k]) ? JSON.stringify(p[k]) : p[k])));
  }
  await q(`DELETE FROM colleges`);
  for (const c of CONFIG.colleges) {
    await q(`INSERT INTO colleges (id, name, city, state, aishe_code, slug, email_domains, is_partner, show_on_website, is_active, code,
               bank_account_name, bank_name, bank_account_number, bank_ifsc, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,true,$9,$2,'HDFC Bank',$10,'HDFC0000001',$11)`,
      [c.id, c.name, c.city, c.state, c.aishe_code, c.slug, JSON.stringify(c.email_domains), c.show_on_website, c.code, `5010${pad(CONFIG.colleges.indexOf(c), 8)}`, simIso()]);
  }
  console.log(`[sim] emptied ${tables.length} tables; config = staging`);
}
const pw = await hash(PASSWORD, ARGON);
const ADMIN_EMAIL = "ops@seed.findtern.test";
const adminRow = await one(`INSERT INTO admins (email, password, name, role) VALUES ($1,$2,'Priya Raghavan','super_admin') RETURNING id`, [ADMIN_EMAIL, pw]);
void adminRow;
const colleges = [];
for (const [i, c] of CONFIG.colleges.entries()) {
  // Every seeded address ends in .test, which never receives mail (a college's real domain, e.g. subodh.com, is never used).
  const domain = `${c.slug.split("-")[0]}.seed.findtern.test`;
  const tpoEmail = `tpo@${domain}`;
  await q(`INSERT INTO college_admins (college_id, name, email, password, is_active, terms_accepted_version, terms_accepted_at) VALUES ($1,$2,$3,$4,true,$5,$6)`,
    [c.id, ["Bhavesh Sharma", "Ritu Malhotra", "Anil Purohit", "Hetal Shah"][i], tpoEmail, pw, TERMS_VERSION, simIso()]);
  colleges.push({ ...c, domain, tpoEmail, size: COLLEGE_SIZES[i] });
}
await stamp();

const admin = () => as("admin", ADMIN_EMAIL);
const employers = [];
for (const [k, e] of EMPLOYERS.entries()) {
  // Employers join over the first month.
  const joinDay = k < 4 ? 0 : int(5, 35);
  employers.push({ ...e, k, joinDay, projects: [], id: null });
}

/* ── students: the plan ── */
const students = [];
{
  let n = 0;
  const mk = (college) => {
    n++;
    const first = FIRST[(n * 7) % FIRST.length], last = LAST[(n * 11 + Math.floor(n / FIRST.length)) % LAST.length];
    const year = college ? pick([1, 2, 2, 3, 3, 3, 4, 4]) : pick([2, 3, 4, 4]);
    const ratings = { communication: r1(3 + rand() * 7), coding: r1(2.5 + rand() * 7.5), aptitude: r1(3 + rand() * 7), interview: r1(3 + rand() * 7) };
    const s = {
      n, first, last, college, year, semester: year * 2 - (chance(0.5) ? 1 : 0), branch: pick(BRANCHES), ratings,
      email: college ? `${first.toLowerCase()}.${last.toLowerCase()}${n}@${college.domain}` : `${first.toLowerCase()}.${last.toLowerCase()}${n}@mail.findtern.test`,
      phone: `9${pad(810000000 + n * 37, 9)}`,
      domain: DOMAINS[n % DOMAINS.length],
      locationTypes: n % 3 === 0 ? ["onsite", "hybrid"] : ["remote", "hybrid"],
      cgpa: r1(5.5 + rand() * 4.3),
      // How far each one goes on their own, and how quickly.
      grit: rand(), pace: 1 + Math.floor(rand() * 4),
      signupDay: int(1, Math.max(2, DAYS - 3)),
      state: "new", nextDay: 0, id: null, hired: false,
    };
    s.nextDay = s.signupDay;
    return s;
  };
  for (const c of colleges) for (let i = 0; i < c.size; i++) students.push(mk(c));
  for (let i = 0; i < INDEPENDENT; i++) students.push(mk(null));
}

/* ── each student's own steps ── */
async function signup(s) {
  const u = await one(`INSERT INTO users (first_name, last_name, email, email_verified, is_active, country_code, phone_number, password, agreed_to_terms, role, profile_visibility, terms_accepted_version, terms_accepted_at, created_at)
    VALUES ($1,$2,$3,true,true,'+91',$4,$5,true,'intern','live',$6,$7,$8) RETURNING id`, [s.first, s.last, s.email, s.phone, pw, TERMS_VERSION, simIso(), simIso()]);
  s.id = u.id;
  const [domain, skills] = s.domain;
  await q(`INSERT INTO intern_onboarding (user_id, pin_code, state, city, bio, experience_json, skills, location_types, preferred_locations, has_laptop, extra_data)
           VALUES ($1,'302026','Rajasthan','Jaipur',$2,'[]',$3,$4,$5,true,'{}')`,
    [u.id, `Student who builds small ${domain.toLowerCase()} projects.`, JSON.stringify(skills), JSON.stringify(s.locationTypes), JSON.stringify(["Jaipur", "Delhi"])]);
}
function fullProfileExtra(s, institution) {
  return {
    academics: {
      level: "bachelors", score: s.cgpa.toFixed(1), degree: ["BBA"].includes(s.branch) ? "BBA" : s.branch === "B.Com" ? "B.Com" : "B.Tech", status: "Pursuing",
      startYear: String(2027 - s.year), endYear: String(2031 - s.year), currentSemester: String(s.semester), scoreType: "cgpa",
      institution, certifications: [], specialization: s.branch, marksheetUploads: [], professionalCourses: [],
      semesterProofUploads: Object.fromEntries([...Array.from({ length: s.semester - 1 }, (_, j) => `marksheet-${j + 1}`), "college-id"].map((key) => [key, { name: `seed-${pad(s.n)}-${key}.png`, type: "image/png", size: 1200 }])),
    },
    languages: [
      { id: "lang-en", language: "english", level: "professional", read: "yes", write: "yes", speak: "yes" },
      { id: "lang-hi", language: "hindi", level: "native", read: "yes", write: "yes", speak: "yes" },
    ],
    extracurricular: [{ id: "act-1", activity: ["Chess", "Cricket", "Debate", "Photography", "Robotics club"][s.n % 5], level: "Intermediate" }],
    emergencyPhone: `71000${pad(s.n, 5)}`, emergencyCountryCode: "+91", secondPocPhone: null, secondPocCountryCode: "+91",
    bankDetails: { bankName: "Seed Bank", ifscCode: "SEED0000001", accountNumber: `20000${pad(s.n, 6)}`, accountHolderName: `${s.first} ${s.last}`, upiId: null },
    ndaAcceptedAt: simIso(), profileSubmittedAt: simIso(), openToWork: true,
  };
}
async function completeProfile(s) {
  const [domain, skills] = s.domain;
  const extra = fullProfileExtra(s, s.college?.name ?? pick(["Manipal University Jaipur", "LNMIIT", "Poornima University", "Amity University Jaipur"]));
  await q(`UPDATE intern_onboarding SET aadhaar_number = $2, pan_number = $3, bio = $4, preview_summary = $5,
             extra_data = coalesce(extra_data,'{}'::jsonb) || $6::jsonb WHERE user_id = $1`,
    [s.id, `8880${pad(s.n, 8)}`, `ABCPS${pad(s.n, 4)}Z`, `Year ${s.year} ${s.branch} student. Builds ${domain.toLowerCase()} projects in ${skills.slice(0, 3).join(", ")}.`,
     `${s.branch}, year ${s.year}.`, JSON.stringify(extra)]);
  await q(`INSERT INTO intern_document (user_id, profile_photo_name, profile_photo_type, profile_photo_size, pan_image_name, pan_image_type, pan_image_size)
           VALUES ($1,'seed-photo.png','image/png',1200,'seed-pan.png','image/png',1200) ON CONFLICT DO NOTHING`, [s.id]);
}
const PROMOS = {}; // code -> row, made by admin
async function studentStep(s) {
  const me = () => as("intern", s.email);
  switch (s.state) {
    case "new":
      await signup(s);
      s.state = s.college ? "join" : "profile";
      s.nextDay = today + (chance(0.7) ? 0 : int(1, 3));
      return;
    case "join": {
      const r = await (await me()).call("POST", "/api/intern/college", { code: s.college.code, year: s.year, branch: s.branch, declaredAdult: true });
      s.state = r.ok ? "profile" : "profile";
      s.nextDay = today + int(0, 2 * s.pace);
      return;
    }
    case "profile":
      if (s.grit < 0.12) { s.state = "stalled"; return; } // signed up, never finished the profile
      await (await me()).call("POST", "/api/intern/account-type", { type: s.college ? "college" : "individual" }, { quiet: true });
      await completeProfile(s);
      s.state = "fee";
      s.nextDay = today + int(0, 3 * s.pace);
      return;
    case "fee": {
      if (s.grit < 0.2) { s.state = "unpaid"; return; } // never paid
      const c = await me();
      let r;
      if (s.college) {
        // Matched from the college's list: accept with no code; otherwise type the personal code from the email.
        r = await c.call("POST", "/api/intern/drive-codes/claim", { declaredAdult: true }, { quiet: true });
        if (!r.ok) {
          const k = await one(`SELECT k.id FROM drive_codes k JOIN drive_roster_entries e ON e.id = k.entry_id WHERE e.college_email_norm = lower($1) AND k.status = 'issued'`, [s.email]);
          // A college account types it into the promo box on Home (which also checks name, phone and email).
          if (k) r = await c.call("POST", "/api/intern/college-promo", { code: deriveDriveCode(k.id, QA_SIGNING_SECRET) });
        }
      }
      else {
        const code = s.n % 4 === 0 ? "LAUNCH20" : s.n % 9 === 0 ? "FIRST500" : undefined;
        r = await c.call("POST", `/api/intern/${s.id}/payment/razorpay/order`, { testPay: true, declaredAdult: true, ...(code ? { promoCode: code } : {}) });
        if (!r.ok && code) r = await c.call("POST", `/api/intern/${s.id}/payment/razorpay/order`, { testPay: true, declaredAdult: true });
      }
      s.state = r.ok ? "ai" : "fee";
      s.nextDay = today + (r.ok ? int(1, 3 * s.pace) : int(3, 8));
      if (!r.ok) s.feeTries = (s.feeTries ?? 0) + 1;
      if (s.feeTries > (s.college ? 8 : 3)) s.state = "unpaid";
      return;
    }
    case "ai": {
      if (s.grit < 0.28) { s.state = "no_ai"; return; } // paid, never took the AI interview
      const a = await admin();
      const r = await a.call("PUT", `/api/admin/interns/${s.id}/ratings`, { ...s.ratings, aiFeedbackLink: "https://example.org/incruiter/report-demo.pdf", aiRecordingLink: "https://example.org/incruiter/recording-demo.mp4" });
      s.state = r.ok ? "check" : "ai";
      s.nextDay = today + int(1, 4);
      return;
    }
    case "check": {
      const score = (s.ratings.communication + s.ratings.coding + s.ratings.aptitude + s.ratings.interview) / 4;
      if (s.grit < 0.33 && s.n % 2) { s.nextDay = today + int(5, 20); s.grit = 0.4; return; } // waits a while in Findtern's check
      const r = await (await admin()).call("PUT", `/api/admin/interns/${s.id}/approval`, { approvalStatus: score < 4.6 ? "Rejected" : "Approved" });
      s.state = r.ok ? (score < 4.6 ? "rejected" : "pool") : "check";
      s.nextDay = today + 1;
      if (s.state === "pool") { s.poolSince = today; pool.add(s); }
      return;
    }
    default:
      return;
  }
}
const pool = new Set();

/* ── employers ── */
async function employerJoin(e) {
  const row = await one(`INSERT INTO employers (name, company_name, company_email, email_verified, country_code, phone_number, password, agreed_to_terms,
       website_url, company_size, country, city, state, billing_pincode, primary_contact_name, primary_contact_role,
       setup_completed, onboarding_completed, is_active, terms_accepted_version, terms_accepted_at, created_at)
     VALUES ($1,$2,$3,true,'+91',$4,$5,true,$6,'11-50','India',$7,$8,$9,$1,'Hiring Manager',true,true,true,$10,$11,$12) RETURNING id`,
    [e.contact, e.company, e.email, `62000${pad(e.k + 1, 5)}`, pw, `https://${e.company.toLowerCase().replace(/\s+/g, "")}.example.com`, e.city, e.state, e.pin, TERMS_VERSION, simIso(), simIso()]);
  e.id = row.id;
  const c = await as("employer", e.email);
  for (let p = 0; p < 2; p++) {
    const [domain, skills] = DOMAINS[(e.k * 2 + p) % DOMAINS.length];
    const r = await c.call("POST", `/api/employer/${e.id}/projects`, {
      projectName: `${domain} Intern ${["Squad", "Pod", "Team", "Crew"][(e.k + p) % 4]}`, skills, scopeOfWork: "medium-term",
      fullTimeOffer: p === 0, locationType: p === 0 ? "remote" : "hybrid", preferredLocations: p === 0 ? [] : ["Jaipur"], city: e.city, state: e.state, timezone: "Asia/Kolkata",
    });
    const id = r.body?.project?.id ?? r.body?.id ?? (await one(`SELECT id FROM projects WHERE employer_id = $1 ORDER BY created_at DESC LIMIT 1`, [e.id]))?.id;
    // Published straight away by the employer, as the Publish button does.
    // Published by the employer, as the Publish button does.
    if (id) await c.call("POST", `/api/employer/projects/${id}/transition`, { to: "published" });
    if (id) e.projects.push({ id, title: `${domain} Intern`, mode: p === 0 ? "remote" : "hybrid" });
  }
}
const offers = []; // proposals in flight
const interviewsOpen = [];
const visibleSql = `SELECT 1 FROM users u JOIN intern_onboarding o ON o.user_id = u.id WHERE u.id = $1 AND u.is_active
  AND coalesce((o.extra_data->>'openToWork')::boolean, true) AND coalesce(u.profile_visibility, 'live') = 'live' AND o.extra_data->>'approvalStatus' = 'Approved'`;
async function employerDay(e) {
  if (!e.id || [0, 6].includes(weekday(today_iso))) return;
  const c = await as("employer", e.email);
  // Interview or offer someone new from the pool.
  const free = [...pool].filter((s) => !s.hired && !s.busyWith?.has(e.id));
  const todo = Math.round(e.appetite * (chance(0.5) ? 1 : 0) + (chance(e.appetite * 0.4) ? 1 : 0));
  for (let i = 0; i < todo && free.length; i++) {
    const s = free.splice(Math.floor(rand() * free.length), 1)[0];
    if (!(await one(visibleSql, [s.id]))) continue;
    s.busyWith ??= new Set(); s.busyWith.add(e.id);
    const proj = pick(e.projects);
    if (chance(0.55)) {
      const d1 = nextWeekday(addDays(today_iso, int(2, 5)));
      const wall = (d, h) => `${d}T${String(h).padStart(2, "0")}:00`;
      const r = await c.call("POST", `/api/employer/${e.id}/interviews`, { internId: s.id, projectId: proj.id, slot1: wall(d1, 11), slot2: wall(d1, 15), slot3: wall(nextWeekday(addDays(d1, 1)), 11), timezone: "Asia/Kolkata" });
      if (r.ok) {
        const id = r.body?.interview?.id ?? r.body?.id ?? (await one(`SELECT id FROM interviews WHERE intern_id = $1 AND employer_id = $2 ORDER BY created_at DESC LIMIT 1`, [s.id, e.id]))?.id;
        interviewsOpen.push({ id, e, s, proj, state: "requested", day: today, slotDay: d1 });
      }
    } else await sendOffer(e, s, proj);
  }
}
async function sendOffer(e, s, proj) {
  const c = await as("employer", e.email);
  const score = (s.ratings.communication + s.ratings.coding + s.ratings.aptitude + s.ratings.interview) / 4;
  const months = score < 6 ? pick(["1m", "2m"]) : pick(["2m", "3m", "3m", "6m"]);
  const mode = score < 6 ? "remote" : s.locationTypes.includes(proj.mode) ? proj.mode : s.locationTypes.includes("remote") ? "remote" : "hybrid";
  const startDate = nextWeekday(addDays(today_iso, int(6, 14)));
  const monthlyAmount = pick([8000, 10000, 12000, 15000, 20000, 25000]);
  const r = await c.call("POST", `/api/employer/${e.id}/proposals`, {
    internId: s.id, projectId: proj.id, flowType: "direct", agreedToPolicy: true, roleTitle: proj.title,
    jd: `Work with the ${e.company} team on ${proj.title.toLowerCase()} tasks. Weekly demos.`, additionalInfo: "Code review, testing and weekly demos with the team lead.",
    mode, ...(mode === "hybrid" ? { location: `${e.city}, ${e.state}`, city: e.city, state: e.state, officeDays: 3, homeDays: 2 } : {}),
    startDate, duration: months, shiftFrom: "10:00", shiftTo: "18:00", timezone: "Asia/Kolkata", laptop: "candidate", monthlyAmount, currency: "INR",
  });
  if (!r.ok) return null;
  const id = r.body?.proposal?.id ?? r.body?.id ?? (await one(`SELECT id FROM proposals WHERE intern_id = $1 AND employer_id = $2 ORDER BY created_at DESC LIMIT 1`, [s.id, e.id]))?.id;
  const o = { id, e, s, startDate, months: Number(months.replace("m", "")), state: "sent", day: today, replyDay: today + int(0, 2) };
  offers.push(o);
  return o;
}
async function interviewsDay() {
  for (const iv of interviewsOpen) {
    if (iv.state === "requested" && today >= iv.day + 1) {
      if (chance(0.85)) {
        const r = await (await as("intern", iv.s.email)).call("POST", `/api/interviews/${iv.id}/select-slot`, { slot: int(1, 2) });
        iv.state = r.ok ? "scheduled" : "dead";
        // No Google Calendar on the seed companies: Findtern's ops add the meeting link, as they do for such companies.
        if (r.ok) await (await admin()).call("PUT", `/api/admin/interviews/${iv.id}/meeting-link`, { meetingLink: `https://meet.google.com/${["abc", "kdx", "pqr", "mno"][int(0, 3)]}-${pad(int(0, 9999), 4)}-seed` });
      }
      else iv.state = "ignored";
    } else if (iv.state === "scheduled" && today_iso === iv.slotDay && !iv.joined) {
      const row = await one(`SELECT selected_slot, slot1, slot2, slot3 FROM interviews WHERE id = $1`, [iv.id]);
      const at = row && row[`slot${row.selected_slot}`];
      if (!at) { iv.state = "dead"; continue; }
      const back = SIM;
      await setSim(new Date(at).getTime() + 2 * MIN);
      if (chance(0.92)) { const j = await (await as("employer", iv.e.email)).call("POST", `/api/interviews/${iv.id}/join`, {}); iv.joined = j.ok; }
      if (chance(0.13)) iv.noShow = true; // the student never turned up
      await stamp();
      await setSim(Math.max(back, new Date(at).getTime() + 70 * MIN));
      iv.joined ??= false; if (!iv.joined) iv.state = "lapsed";
    } else if (iv.state === "scheduled" && iv.joined && today_iso >= iv.slotDay) {
      const c = await as("employer", iv.e.email);
      if (iv.noShow) { await c.call("POST", `/api/interviews/${iv.id}/mark-missed`, {}); iv.state = "missed"; continue; }
      {
        const r = await c.call("POST", `/api/interviews/${iv.id}/mark-completed`, {});
        iv.state = r.ok ? "done" : "dead";
        if (r.ok) await c.call("POST", `/api/interviews/${iv.id}/feedback`, { rating: int(3, 5), notes: "Clear communicator, solid fundamentals." }, { quiet: true });
        if (r.ok && chance(0.6) && !iv.s.hired) await sendOffer(iv.e, iv.s, iv.proj);
      }
    }
  }
}
const hires = [];
async function offersDay() {
  for (const o of offers) {
    if (o.state === "sent" && today >= o.replyDay) {
      const intern = await as("intern", o.s.email);
      const roll = rand();
      if (o.s.hired) { o.state = "left"; continue; }
      if (roll < 0.06) { const r = await (await as("employer", o.e.email)).call("PATCH", `/api/proposals/${o.id}/status`, { status: "withdrawn", reason: pick(["Role filled by another candidate", "Budget for the role was cut", "Project paused this quarter"]) }); o.state = r.ok ? "withdrawn" : o.state; }
      else if (roll < 0.66) { const r = await intern.call("PATCH", `/api/proposals/${o.id}/status`, { status: "accepted", agreedToTerms: true }); o.state = r.ok ? "accepted" : "noreply"; o.payDay = today + int(0, 4); }
      else if (roll < 0.82) { const r = await intern.call("PATCH", `/api/proposals/${o.id}/status`, { status: "rejected", acknowledgeGuaranteeEnd: true }); o.state = r.ok ? "rejected" : "noreply"; }
      else o.state = "noreply"; // the nightly sweep expires it at the start date
    } else if (o.state === "accepted" && today >= o.payDay) {
      if (o.s.hired || o.e.k === 7 && chance(0.5)) { o.state = "unpaid"; continue; } // one company is slow to pay: some lapse
      const sc = (o.s.ratings.communication + o.s.ratings.coding + o.s.ratings.aptitude + o.s.ratings.interview) / 4;
      const mode = sc < 6 || chance(0.25) ? "upfront" : "postpaid";
      const c = await as("employer", o.e.email);
      let r = await c.call("POST", `/api/employer/${o.e.id}/payment/razorpay/order`, { currency: "INR", proposalIds: [o.id], mode, paymentIndex: 0, testPay: true });
      if (!r.ok && mode === "upfront") r = await c.call("POST", `/api/employer/${o.e.id}/payment/razorpay/order`, { currency: "INR", proposalIds: [o.id], mode: "postpaid", paymentIndex: 0, testPay: true });
      if (r.ok) { o.state = "hired"; o.s.hired = true; pool.delete(o.s); hires.push({ ...o, mode, sheets: {} }); }
      else o.state = "unpaid";
    }
  }
}
/* Running hires: timesheets, monthly payments, stipends, completion. */
async function hiresDay() {
  for (const h of hires) {
    if (h.done || today_iso < h.startDate) continue;
    const intern = await as("intern", h.s.email);
    const emp = await as("employer", h.e.email);
    // The month in progress (and any month just ended that has no sheet yet).
    const months = [];
    for (let k = 0; k < h.months; k++) { const ms = monthStart(h.startDate, k); if (ms <= today_iso) months.push([k, ms]); }
    for (const [k, ms] of months) {
      let sh = h.sheets[k];
      if (!sh) {
        const r = await intern.call("POST", "/api/intern/timesheets", { proposalId: h.id, month: ms.slice(0, 7) });
        const id = r.body?.timesheet?.id ?? r.body?.id ?? (await one(`SELECT id FROM timesheets WHERE proposal_id = $1 ORDER BY period_start DESC LIMIT 1`, [h.id]))?.id;
        if (!id) continue;
        sh = h.sheets[k] = { id, state: "draft", lazy: chance(0.12) };
      }
      const row = await one(`SELECT period_start, period_end, status, entries FROM timesheets WHERE id = $1`, [sh.id]);
      if (!row) continue;
      const ps = isoOf(row.period_start), pe = isoOf(row.period_end);
      if (sh.state === "draft" && today_iso >= pe) {
        const entries = [];
        for (let d = ps; d <= pe; d = addDays(d, 1)) {
          const off = [0, 6].includes(weekday(d));
          const absent = !off && (sh.lazy ? chance(0.25) : chance(0.04));
          entries.push({ date: d, hours: off || absent ? 0 : pick([8, 8, 8, 7.5, 8.5]), note: "", status: off ? "Fixed off" : absent ? "Absent" : "Present" });
        }
        const p = await intern.call("PATCH", `/api/intern/timesheets/${sh.id}`, { entries });
        if (p.ok) { const s2 = await intern.call("POST", `/api/intern/timesheets/${sh.id}/submit`, {}); if (s2.ok) { sh.state = "submitted"; sh.decideDay = today + int(1, 3); } }
      } else if (sh.state === "submitted" && today >= sh.decideDay) {
        const r = await emp.call("PATCH", `/api/timesheets/${sh.id}/decision`, chance(0.06) && !sh.rejectedOnce ? { decision: "rejected", reason: "Two days are missing notes, please add them." } : { decision: "approved" });
        if (r.ok) { if (r.body?.timesheet?.status === "rejected" || (await one(`SELECT status FROM timesheets WHERE id = $1`, [sh.id]))?.status === "rejected") { sh.rejectedOnce = true; sh.state = "draft"; } else sh.state = "approved"; }
      }
    }
    // Monthly dues: the employer pays what checkout asks for, on the day it is due (sometimes a few days late).
    if (h.mode === "postpaid" && chance(0.7)) {
      const due = await emp.call("POST", `/api/employer/${h.e.id}/payment/razorpay/order`, { currency: "INR", proposalIds: [h.id], mode: "postpaid", paymentIndex: (h.monthsPaid ?? 1), testPay: true }, { quiet: true });
      if (due.ok) h.monthsPaid = (h.monthsPaid ?? 1) + 1;
    }
    // Completion: after the last month's sheet is approved, the employer marks it complete; admin pays the bonus.
    const last = h.sheets[h.months - 1];
    if (last?.state === "approved" && !h.completed && chance(0.6)) {
      const r = await emp.call("POST", `/api/proposals/${h.id}/complete`, {});
      if (r.ok) { h.completed = true; h.bonusDay = today + int(2, 7); }
    }
    if (h.completed && !h.bonused && today >= h.bonusDay) {
      const r = await (await admin()).call("POST", `/api/admin/interns/${h.s.id}/completion-bonus`, { proposalId: h.id });
      h.bonused = r.ok || r.status === 409; h.done = h.bonused;
    }
  }
}
const isoOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
function monthStart(startIso, k) { const [y, m, d] = startIso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + k, 1)); t.setUTCDate(Math.min(d, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); return t.toISOString().slice(0, 10); }

/* Admin: stipends from the dues list, paid a few days after they fall due; follow-up calls. */
async function adminDay() {
  if ([0, 6].includes(weekday(today_iso))) return;
  const a = await admin();
  // Stipends: the rows the Stipend page shows today, paid with "Log a payment" exactly as its form posts them
  // (amount and breakdown from the approved timesheet), a few days after the month closes.
  const { loadStipendRows } = await import("../../src/lib/admin/finance/intern-stipend-load.ts");
  for (const r of await loadStipendRows(new Date(SIM))) {
    const e = r.estimate;
    if (!e || !r.nextMonth || !e.window || e.window.end > addDays(today_iso, -2) || !(e.netMinor > 0) || e.approvedDays === 0 || !chance(0.5)) continue;
    await a.call("POST", "/api/admin/billing/stipends", {
      internId: r.internId, kind: "stipend", proposalId: r.proposalId, amountMinor: e.netMinor, currency: "INR",
      referenceId: `UTR${today_iso.replace(/-/g, "")}${int(1000, 9999)}`, paidOn: today_iso,
      breakdown: { month: r.nextMonth, monthlyMinor: e.monthlyMinor, hourlyMinor: e.hourlyMinor, workedHours: e.workedHours, absentHours: e.absentHours, unpaidHours: e.unpaidHours, deductionMinor: e.deductionMinor },
    });
  }
  // Completion bonuses waiting to be paid: ops pay them within the week.
  for (const b of await q(`SELECT id, intern_id FROM intern_payouts WHERE kind = 'completion_bonus' AND status = 'pending'`)) {
    if (chance(0.4)) await a.call("POST", `/api/admin/interns/${b.intern_id}/payouts/${b.id}/mark-paid`, { referenceId: `BON${today_iso.replace(/-/g, "")}${int(100, 999)}` });
  }
  // A few follow-up calls to companies and students who stalled.
  if (chance(0.4)) {
    const stalled = students.filter((s) => s.id && ["unpaid", "no_ai", "stalled"].includes(s.state));
    if (stalled.length) { const s = pick(stalled); await a.call("POST", "/api/admin/follow-ups", { targetType: "student", targetId: s.id, call: 1, done: true, note: pick(["Called, will finish this week", "No answer", "Asked about the fee, sent details"]) }); }
  }
}

/* Colleges: seats bought by admin record, TPO code, drives, nudges. */
async function collegeSetup(c) {
  // The placement officer adds the college's student list in their console; Findtern opens a drive order for the
  // fees the college pays, records its bank transfer, and imports the list (matched students can then claim).
  const tpo = await as("college", c.tpoEmail);
  const mine = students.filter((s) => s.college === c && s.grit >= 0.06); // a few never make it onto the list
  const csv = ["Name,Email,Phone,Roll No,Year,Branch", ...mine.map((s) => `${s.first} ${s.last},${s.email},${s.phone},${2026 - s.year}${c.code.slice(-3)}${pad(s.n, 4)},${s.year},${s.branch}`)].join("\n");
  await tpo.call("POST", "/api/college/roster", { csv });
  const a = await admin();
  const o = await a.call("POST", `/api/admin/colleges/${c.id}/drive-orders`, { slots: Math.round(c.size * 1.1), feePerStudentMinor: 80000, codeValidUntil: new Date(SIM + (DAYS + 60) * DAY).toISOString() });
  c.orderId = o.body?.order?.id ?? o.body?.id ?? (await one(`SELECT id FROM college_drive_orders WHERE college_id = $1 ORDER BY created_at DESC LIMIT 1`, [c.id]))?.id;
  if (c.orderId) await a.call("POST", `/api/admin/drive-orders/${c.orderId}/payment`, { method: "bank", reference: `UTR-SEED-${pad(colleges.indexOf(c) + 1)}` });
}
/** Findtern imports the college's list again: students who signed up since are matched and can claim. */
async function collegeImport(c) {
  if (!c.orderId) return;
  const a = await admin();
  const r = await a.call("POST", `/api/admin/drive-orders/${c.orderId}/imports`, { source: "college_list" });
  if (r.body?.importId) await a.call("POST", `/api/admin/imports/${r.body.importId}/confirm`, {});
  // The codes go out by email (logged here); students type theirs in.
  await a.call("POST", `/api/admin/drive-orders/${c.orderId}/campaign`, {});
}
const drives = [];
async function collegeDay(c) {
  const tpo = await as("college", c.tpoEmail);
  // Two drives over the window: one that has finished, one live near the end.
  const ci = colleges.indexOf(c);
  const windows = [[Math.round(DAYS * 0.25) + ci * 8, 5], [DAYS - 33 + ci * 9, ci === 3 ? 7 : 5], ...(ci === 0 ? [[DAYS + 6, 5]] : [])];
  for (const [at, len] of windows) {
    if (today !== Math.min(at - 4, DAYS)) continue;
    const joined = employers.filter((e) => e.id);
    const invited = joined.slice(0, 4 + (colleges.indexOf(c) % 3)).map((e) => ({ company: e.company, email: e.email }));
    const r = await tpo.call("POST", "/api/college/drives", {
      title: `${at > DAYS ? "Spring" : at > DAYS / 2 ? "Winter" : "Monsoon"} internship drive ${c.name.split(" ")[0]}`, kind: "internship", audience: "tech",
      description: "Internships with interviews live inside the drive.",
      startsAt: new Date(`${addDays(today_iso, 4)}T10:00:00+05:30`).toISOString(), endsAt: new Date(`${addDays(today_iso, 4 + len)}T18:00:00+05:30`).toISOString(),
      eligibility: { years: [2, 3, 4] }, invitedEmployers: invited,
    });
    if (r.ok) {
      const token = (r.body.url ?? "").split("/").pop();
      const d = { id: r.body.id, c, token, startDay: today + 4, endDay: today + 4 + len, invited: joined.slice(0, invited.length), joined: new Set() };
      drives.push(d);
    }
  }
  if (today === 6 + colleges.indexOf(c) * 2) await collegeImport(c);
  // Nudge students who have not finished, once a week.
  if (weekday(today_iso) === 1) {
    const ids = students.filter((s) => s.college === c && s.id && ["stalled", "unpaid", "no_ai", "profile", "fee"].includes(s.state)).map((s) => s.id).slice(0, 40);
    if (ids.length) await tpo.call("POST", "/api/college/nudge", { kind: "online", userIds: ids }, { quiet: true });
  }
}
async function drivesDay() {
  for (const d of drives) {
    if (today < d.startDay || today > d.endDay) continue;
    for (const e of d.invited) {
      const c = await as("employer", e.email);
      // Invited companies are joined automatically when they sign in (campus-lock.ts); the rest use the link.
      if (!d.joined.has(e.id) && (await one(`SELECT 1 FROM college_drive_employers WHERE drive_id = $1 AND employer_id = $2`, [d.id, e.id]))) d.joined.add(e.id);
      if (!d.joined.has(e.id) && chance(0.8)) { const r = await c.call("POST", "/api/drives/join", { token: d.token }, { quiet: true }); if (r.ok) d.joined.add(e.id); }
      if (!d.joined.has(e.id)) continue;
      const cands = [...pool].filter((s) => s.college === d.c && !s.hired);
      for (let i = 0; i < 2 && cands.length; i++) {
        const s = cands.splice(Math.floor(rand() * cands.length), 1)[0];
        await c.call("POST", `/api/employer/drives/${d.id}/shortlist`, { userId: s.id, on: true }, { quiet: true });
        if (chance(0.5)) {
          const m = await c.call("POST", `/api/employer/drives/${d.id}/meetings`, { userId: s.id, inMinutes: pick([0, 5, 10]) }, { quiet: true });
          const mid = m.body?.meeting?.id ?? m.body?.id;
          if (mid && chance(0.75)) await (await as("intern", s.email)).call("POST", `/api/intern/college/meetings/${mid}`, { action: chance(0.8) ? "accept" : "decline" }, { quiet: true });
          if (chance(0.35)) await sendOffer(e, s, pick(e.projects));
        }
      }
    }
  }
}
async function onlineWindow() {
  const online = students.filter((s) => s.id && !["new", "stalled"].includes(s.state) && chance(s.hired ? 0.35 : 0.45 + s.grit * 0.3));
  if (!online.length) return;
  const len = int(8, 22);
  for (let m = 0; m < len; m++) {
    await setSim(dayStart(today) + 19 * HOUR + m * MIN + 5000);
    const now = online.filter((s) => m < (s.n % 7) + len - 6); // some leave earlier
    await Promise.all(now.map(async (s) => {
      const c = await as("intern", s.email);
      await c.call("POST", "/api/presence/heartbeat", {}, { quiet: true });
      if (s.college && m % 5 === 0) await c.call("POST", "/api/intern/college/heartbeat", {}, { quiet: true });
    }));
    if (m === 3) { try { await drivesDay(); } catch (err) { appendFileSync(ERRLOG, `${today_iso} drivesDay ${err.message}\n`); } }
    await stamp();
  }
}
const CONTACT_LINES = [
  ["hiring", "Hiring 3 interns for our analytics team", "We are a 40-person fintech in Pune. Can someone walk us through the plans?"],
  ["intern", "Fee paid but profile still in review", "I paid the fee two days ago and my profile still says in review. Please check."],
  ["college", "Partnering for our placement cell", "We are the placement cell of a Jaipur college and want to run a drive with Findtern."],
  ["general", "Invoice copy needed", "Please send a copy of last month's invoice to our accounts team."],
];
async function extrasDay() {
  // Website contact form: a few people write in each week.
  if (chance(0.35)) {
    const [type, subject, message] = pick(CONTACT_LINES);
    const f = pick(FIRST), l = pick(LAST);
    await client("web").call("POST", "/api/website/contact", { firstName: f, lastName: l, email: `${f.toLowerCase()}.${l.toLowerCase()}${int(1, 99)}@visitor.findtern.test`, countryCode: "+91", phone: `98${pad(int(10000000, 99999999), 8)}`, queryType: type, subject, message }, { quiet: true });
  }
  // A company asks admin about a project now and then.
  if (chance(0.15)) {
    const e = pick(employers.filter((x) => x.id && x.projects.length));
    if (e) await (await as("employer", e.email)).call("POST", `/api/employer/projects/${pick(e.projects).id}/contact-admin`, { message: pick(["Can you suggest candidates with stronger SQL?", "Please extend this listing by two weeks.", "We want to change the work mode to hybrid."]) }, { quiet: true });
  }
  // A college student who never got going asks to leave the college; the TPO decides a few days later.
  if (chance(0.06)) {
    const s = pick(students.filter((x) => x.college && x.id && ["stalled", "unpaid"].includes(x.state) && !x.leave));
    if (s) { const r = await (await as("intern", s.email)).call("POST", "/api/intern/college/leave-request", { reason: "Transferred to another university" }, { quiet: true }); if (r.ok) s.leave = today; }
  }
  for (const c of colleges) {
    const tpo = await as("college", c.tpoEmail);
    for (const lr of await q(`SELECT id FROM college_leave_requests WHERE college_id = $1 AND status = 'pending' AND created_at < $2`, [c.id, simIso(SIM - 2 * DAY)]).catch(() => [])) {
      await tpo.call("POST", "/api/college/leave-requests/decide", { ids: [lr.id], action: chance(0.7) ? "approve" : "reject", note: "Checked with the department." }, { quiet: true });
    }
    // The college withdraws its earned incentives once they add up; Findtern pays the request a few days later.
    const bal = await one(`SELECT coalesce(sum(amount_minor),0)::int b FROM college_wallet_entries WHERE college_id = $1`, [c.id]);
    if (bal.b >= 200000 && weekday(today_iso) === 3 && chance(0.6)) await tpo.call("POST", "/api/college/payouts", { amountMinor: bal.b }, { quiet: true });
    const open = await one(`SELECT id, created_at FROM college_payouts WHERE college_id = $1 AND status = 'requested'`, [c.id]);
    if (open && SIM - new Date(open.created_at).getTime() > 3 * DAY) await (await admin()).call("POST", `/api/admin/colleges/${c.id}/payouts/${open.id}`, { action: "paid", referenceId: `NEFT${today_iso.replace(/-/g, "")}${int(100, 999)}` });
  }
}
/* Admin money corrections: a refund with its credit note on a couple of orders. */
async function refundsOnce() {
  const orders = await q(`SELECT id, order_id, amount_minor FROM employer_payments WHERE status = 'paid' AND amount_minor > 0 ORDER BY paid_at LIMIT 40`);
  const a = await admin();
  for (const o of orders.filter((_, i) => i % 13 === 5).slice(0, 2)) {
    await a.call("POST", `/api/admin/orders/${o.order_id}/refund`, { amountMinor: Math.round(o.amount_minor * 0.1), currency: "INR", referenceId: `RFND${int(10000, 99999)}`, refundedOn: istDate(), reason: "Part refund: intern joined two days late", idempotencyKey: `sim-refund-${o.id.slice(0, 8)}`, issueCreditNote: true });
  }
}

/* ── the days ── */
let today = 0, today_iso = istDate(START);
console.log(`[sim] ${students.length} students (${INDEPENDENT} independent), ${employers.length} companies, ${colleges.length} colleges, ${DAYS} days from ${today_iso}`);
// Promo codes the admin runs for independent students.
await setSim(dayStart(0) + 10 * HOUR);
{
  const a = await admin();
  for (const [code, type, value] of [["LAUNCH20", "percentage", 20], ["FIRST500", "fixed", 50000]]) {
    await a.call("POST", "/api/admin/promo-codes", { code, description: code === "LAUNCH20" ? "Launch offer for students" : "₹500 off the first fee", discountType: type, discountValue: value, appliesTo: "intern", audience: "student", maxUsages: 500, isActive: true });
  }
  for (const c of colleges) await collegeSetup(c);
  await stamp();
}
const t0 = Date.now();
for (today = 0; today <= DAYS; today++) {
  today_iso = istDate(dayStart(today) + 12 * HOUR);
  const hours = [9.5, 11, 13, 15.5, 17.5, 20];
  // Morning: employers who join today; students, in a random order, at random hours.
  await setSim(dayStart(today) + 9 * HOUR + int(0, 50) * MIN);
  for (const e of employers) if (!e.id && today >= e.joinDay) { await employerJoin(e); await stamp(); }
  const due = students.filter((s) => s.nextDay <= today && !["stalled", "unpaid", "no_ai", "rejected", "pool"].includes(s.state)).sort(() => rand() - 0.5);
  for (const [i, s] of due.entries()) {
    await setSim(dayStart(today) + hours[i % hours.length] * HOUR + int(0, 80) * MIN);
    try { await studentStep(s); } catch (err) { appendFileSync(ERRLOG, `${today_iso} student ${s.n} ${s.state} ${err.message}\n`); }
    await stamp();
  }
  await setSim(dayStart(today) + 12 * HOUR + int(0, 60) * MIN);
  for (const c of colleges) { try { await collegeDay(c); } catch (err) { appendFileSync(ERRLOG, `${today_iso} college ${err.message}\n`); } await stamp(); }
  for (const e of employers) { try { await employerDay(e); } catch (err) { appendFileSync(ERRLOG, `${today_iso} employer ${err.message}\n`); } await stamp(); }
  await setSim(dayStart(today) + 14 * HOUR + int(0, 60) * MIN);
  for (const fn of [interviewsDay, offersDay]) { try { await fn(); } catch (err) { appendFileSync(ERRLOG, `${today_iso} ${fn.name} ${err.message}\n`); } await stamp(); }
  await setSim(dayStart(today) + 17 * HOUR + int(0, 60) * MIN);
  for (const fn of [hiresDay, adminDay]) { try { await fn(); } catch (err) { appendFileSync(ERRLOG, `${today_iso} ${fn.name} ${err.message}\n`); } await stamp(); }
  if (today === DAYS - 10) { await refundsOnce(); await stamp(); }
  // Evening: students online, minute by minute (the app's own heartbeats make presence and online time); drive calls
  // happen while they are online.
  try { await onlineWindow(); } catch (err) { appendFileSync(ERRLOG, `${today_iso} online ${err.message}\n`); }
  await setSim(dayStart(today) + 21 * HOUR + int(0, 40) * MIN);
  try { await extrasDay(); } catch (err) { appendFileSync(ERRLOG, `${today_iso} extras ${err.message}\n`); }
  await stamp();
  // The nightly jobs, after midnight IST.
  await setSim(dayStart(today + 1) + 1 * HOUR);
  await cron();
  await stamp();
  if (today % 10 === 0 || today === DAYS) {
    const st = {}; for (const s of students) st[s.state] = (st[s.state] ?? 0) + 1;
    const off = {}; for (const o of offers) off[o.state] = (off[o.state] ?? 0) + 1;
    console.log(`[sim] day ${today}/${DAYS} ${today_iso} (${Math.round((Date.now() - t0) / 1000)}s) students ${JSON.stringify(st)} offers ${JSON.stringify(off)} hires ${hires.length} route errors ${Object.values(routeErrors).reduce((a, b) => a + b, 0)}`);
  }
}
// Back to the real now: the clock file and database offset go to 0.
await setSim(Date.now());
writeFileSync(CLOCK, "0");
await q(`UPDATE simclock.cfg SET offset_ms = 0`);
console.log("[sim] route errors by route:", JSON.stringify(Object.entries(routeErrors).sort((a, b) => b[1] - a[1]).slice(0, 40), null, 1));
// Every submitted profile still passes the app's own form check.
const badRows = (await q(`SELECT * FROM intern_onboarding WHERE extra_data ? 'profileSubmittedAt'`)).filter((r) => {
  const v = validateProfile(
    { ...emptyDraft(), ...draftFromRecord({ userId: r.user_id, pinCode: r.pin_code, state: r.state, city: r.city, aadhaarNumber: r.aadhaar_number, panNumber: r.pan_number, bio: r.bio, experienceJson: r.experience_json, skills: r.skills, locationTypes: r.location_types, preferredLocations: r.preferred_locations, hasLaptop: r.has_laptop, previewSummary: r.preview_summary, extraData: r.extra_data }) },
    { hasPhoto: true, hasPanImage: true, hasAadhaarImage: false, collegeVerified: r.extra_data?.accountType === "college" },
  );
  return Object.keys(v?.errors ?? {}).length > 0;
});
const bad = badRows.length;
console.log(`[sim] submitted profiles failing the form check: ${bad}`);
writeFileSync(".sim/logins.json", JSON.stringify({ password: PASSWORD, admin: ADMIN_EMAIL, tpos: colleges.map((c) => c.tpoEmail), employers: EMPLOYERS.map((e) => e.email), students: students.filter((s) => s.id).map((s) => ({ email: s.email, state: s.state, hired: s.hired })) }, null, 1));
void createHash;
await db.end();
