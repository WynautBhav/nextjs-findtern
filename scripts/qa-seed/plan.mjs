// QA seed plan: every row the QA_SEED_2026_11 seed inserts, built in memory. No database, no network, no env reads.
// Deterministic: ids come from sha1(TAG:kind:key), so a re-run produces the same ids (idempotency) and the cleanup
// recomputes the exact id list (manifest). Only the time-relative values and password hashes vary between runs.
//
// Rules this file keeps (checked by src/lib/qa-seed.test.ts):
//  - every text identity carries the tag, every email is @example.invalid, every phone is +000;
//  - no payment / order / outbox / hired rows, no push rows; intern pay lives only in intern-only fields;
//  - every id a row points at is another row of the plan (there are no database foreign keys, so the screens would
//    silently drop a row that points at nothing).
import { createHash, createHmac } from "node:crypto";

export const TAG = "QA_SEED_2026_11";
export const TAG_SLUG = "qa-seed-2026-11";
export const EMAIL_DOMAIN = "example.invalid";
export const TERMS_VERSION = "2026-11-06"; // CURRENT_TERMS_VERSION in src/lib/terms.ts
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Insert order. Cleanup deletes in the reverse order. */
export const TABLE_ORDER = [
  "admins", "colleges", "college_admins", "college_roster", "employers", "projects",
  "users", "intern_onboarding", "intern_document", "college_memberships",
  "college_presence", "user_presence", "presence_minutes",
  "college_drives", "college_drive_employers", "college_drive_shortlist", "college_drive_meetings",
  "interviews", "proposals", "proposal_withdrawals",
  "admin_follow_ups", "notifications", "college_nudges", "contact_messages", "admin_audit_log",
];

/**
 * The column that carries the visible tag, per table, with the SQL that proves a row is tagged. Tables with no text
 * column of their own are "id" only: deleted by manifest id, never by a pattern.
 */
export const TAG_GUARD = {
  admins: `name LIKE '%${TAG}%'`,
  colleges: `name LIKE '%${TAG}%'`,
  college_admins: `name LIKE '%${TAG}%'`,
  college_roster: `email LIKE '%${TAG_SLUG}%@${EMAIL_DOMAIN}'`,
  employers: `company_name LIKE '%${TAG}%'`,
  projects: `project_name LIKE '%${TAG}%'`,
  users: `last_name = '${TAG}' AND email LIKE '%@${EMAIL_DOMAIN}'`,
  intern_onboarding: `extra_data->>'qaSeed' = '${TAG}'`,
  college_drives: `title LIKE '%${TAG}%'`,
  interviews: `notes LIKE '%${TAG}%'`,
  proposals: `offer_details->>'qaSeed' = '${TAG}'`,
  proposal_withdrawals: `reason LIKE '%${TAG}%'`,
  admin_follow_ups: `note LIKE '%${TAG}%'`,
  notifications: `data->>'qaSeed' = '${TAG}'`,
  contact_messages: `subject LIKE '%${TAG}%'`,
  admin_audit_log: `meta->>'qaSeed' = '${TAG}'`,
};

/** The primary-key column per table (presence_minutes has a composite key and is deleted by its seeded user ids). */
export const PK = {
  college_presence: "user_id", user_presence: "user_id", presence_minutes: "user_id", proposal_withdrawals: "proposal_id",
};
export const pkOf = (table) => PK[table] ?? "id";

export function uid(kind, key) {
  const b = createHash("sha1").update(`${TAG}:${kind}:${key}`).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const derive = (seedKey, label, len = 18) => createHmac("sha256", seedKey).update(`${TAG}:${label}`).digest("base64url").slice(0, len);
const pad = (n, w = 2) => String(n).padStart(w, "0");
const NON_LOGIN = "!qa-seed-no-login"; // not an argon2 string: verify() fails, so the account cannot sign in

/* ── Fixed shapes ───────────────────────────────────────────────────────── */
const COLLEGES = [
  { key: "jaipur", name: "QA Seed Institute of Technology", city: "Jaipur", state: "Rajasthan", pin: "302026", code: "QSJPR1", admin: true, tpo: "Asha Jaipur" },
  { key: "pune", name: "QA Seed College of Engineering", city: "Pune", state: "Maharashtra", pin: "411001", code: "QSPNE2", admin: true, tpo: "Bala Pune" },
  { key: "chennai", name: "QA Seed University", city: "Chennai", state: "Tamil Nadu", pin: "600001", code: "QSCHN3", admin: true, tpo: "Chitra Chennai" },
  // B9: a college with TPO contact columns only and no college_admins login.
  { key: "lucknow", name: "QA Seed Polytechnic", city: "Lucknow", state: "Uttar Pradesh", pin: "226001", code: "QSLKO4", admin: false, tpo: "Dev Lucknow" },
];
const BRANCH_DEGREE = { CSE: "B.Tech", ECE: "B.Tech", ME: "B.Tech", "AI & DS": "B.Tech", BBA: "BBA", BCA: "BCA" };

/* ── The plan ───────────────────────────────────────────────────────────── */
/**
 * @param {{ now?: number, seedKey: string, hash: (plain: string) => string, origin?: string }} opts
 */
export function buildPlan({ now = Date.now(), seedKey, hash, origin = "https://findtern.vercel.app" }) {
  const iso = (off) => new Date(now + off).toISOString();
  const dateOnly = (off) => iso(off).slice(0, 10);
  const T = Object.fromEntries(TABLE_ORDER.map((t) => [t, []]));
  const add = (table, row) => { T[table].push(row); return row; };
  const id = uid;
  const logins = []; // {role, key, email, password}: written to the local credentials file only
  const login = (role, key, email, label) => { const password = `Qa-${derive(seedKey, `pw:${label}`, 14)}!`; logins.push({ role, key, email, password }); return hash(password); };
  const email = (key) => `${TAG_SLUG}.${key}@${EMAIL_DOMAIN}`;
  let phoneSeq = 0;
  const phone = () => `0000${pad(++phoneSeq, 6)}`;

  /* admin (the "by" name on follow-ups, audit rows, nudges): can never sign in */
  const adminId = id("admin", "qa");
  add("admins", { id: adminId, email: email("admin"), password: NON_LOGIN, name: `QA Seed Admin [${TAG}]`, role: "admin", created_at: iso(-45 * DAY) });

  /* colleges + TPO logins */
  const college = {};
  for (const c of COLLEGES) {
    const cid = id("college", c.key);
    college[c.key] = { ...c, id: cid };
    add("colleges", {
      id: cid, name: `${c.name} [${TAG}]`, city: c.city, state: c.state, slug: `${TAG_SLUG}-${c.key}`, code: c.code,
      email_domains: [`${TAG_SLUG}.${c.key}.${EMAIL_DOMAIN}`], is_partner: true, show_on_website: false, sort_order: 9999, is_active: true,
      tpo_name: `${c.tpo} [${TAG}]`, tpo_email: email(`tpo-${c.key}`), tpo_phone: `0000${pad(800 + COLLEGES.indexOf(c), 6)}`, created_at: iso(-50 * DAY),
    });
    if (c.admin) {
      const aid = id("college_admin", c.key);
      college[c.key].adminId = aid;
      add("college_admins", {
        id: aid, college_id: cid, name: `${c.tpo} [${TAG}]`, email: email(`tpo-${c.key}`), password: login("college", c.key, email(`tpo-${c.key}`), `tpo-${c.key}`),
        is_active: true, terms_accepted_version: TERMS_VERSION, terms_accepted_at: iso(-40 * DAY), created_at: iso(-48 * DAY),
      });
    }
  }

  /* employers + projects: acme = internship AND full-time, bolt = internship, cedar = full-time, delta = invited, never joined */
  const EMP = [
    { key: "acme", company: "Acme QA Labs", name: "Asha Acme", city: "Bengaluru", state: "Karnataka", pin: "560001", projects: [["intern", "Frontend Intern", false], ["ft", "Frontend Engineer (full-time)", true]] },
    { key: "bolt", company: "Bolt QA Works", name: "Bhanu Bolt", city: "Pune", state: "Maharashtra", pin: "411001", projects: [["intern", "Data Intern", false], ["intern2", "Marketing Intern", false]] },
    { key: "cedar", company: "Cedar QA Finance", name: "Chetan Cedar", city: "Mumbai", state: "Maharashtra", pin: "400001", projects: [["ft", "Analyst (full-time)", true]] },
    { key: "delta", company: "Delta QA Studio", name: "Divya Delta", city: "Jaipur", state: "Rajasthan", pin: "302001", projects: [["intern", "Design Intern", false]] },
  ];
  const emp = {};
  for (const e of EMP) {
    const eid = id("employer", e.key);
    emp[e.key] = { ...e, id: eid, project: {} };
    add("employers", {
      id: eid, name: `${e.name} [${TAG}]`, company_name: `${e.company} [${TAG}]`, company_email: email(`emp-${e.key}`), email_verified: true,
      country_code: "+000", phone_number: phone(), password: login("employer", e.key, email(`emp-${e.key}`), `emp-${e.key}`), agreed_to_terms: true,
      terms_accepted_version: TERMS_VERSION, terms_accepted_at: iso(-30 * DAY), website_url: "https://example.invalid", company_size: "11-50",
      country: "India", city: e.city, state: e.state, billing_pincode: e.pin, primary_contact_name: e.name, primary_contact_role: "Hiring Manager",
      setup_completed: true, onboarding_completed: true, is_active: true, created_at: iso(-35 * DAY),
    });
    for (const [pk, title, ft] of e.projects) {
      const pid = id("project", `${e.key}-${pk}`);
      emp[e.key].project[pk] = pid;
      add("projects", {
        id: pid, employer_id: eid, project_name: `${title} [${TAG}]`, skills: ["React", "TypeScript", "SQL"], scope_of_work: "medium-term", full_time_offer: ft,
        location_type: "remote", preferred_locations: [], city: e.city, state: e.state, timezone: "Asia/Kolkata", status: "active",
        description: "QA seed project. Not a real opening.", published_at: iso(-30 * DAY), created_at: iso(-31 * DAY), updated_at: iso(-30 * DAY),
      });
    }
  }

  /* ── students ───────────────────────────────────────────────────────── */
  const students = [];
  let n = 0;
  const ratingsFor = (score) => (score === null ? null : {
    communication: Math.min(10, Math.round((score + 0.3) * 10) / 10), coding: Math.max(0, Math.round((score - 0.4) * 10) / 10),
    aptitude: Math.round(score * 10) / 10, interview: Math.round(score * 10) / 10,
  });
  /**
   * @param {string} key
   * @param {{ college: string, label: string, cgpa?: string|null, year?: number, sem?: number, branch?: string, degree?: string, stage?: string,
   *   score?: number|null, seen?: object, minutes?: number[], notes?: string, rawAcademics?: object, rosterOnly?: boolean, expectCgpa?: number|null,
   *   loginPassword?: boolean, twoRows?: boolean, noApprovalKey?: boolean, otwOff?: boolean, leftDays?: number, claimed?: boolean, aiStatus?: string }} o
   */
  const stu = (key, o) => {
    n += 1;
    const c = college[o.college];
    const branch = o.branch ?? "CSE";
    const s = {
      key, n, id: id("user", key), college: o.college, collegeId: c.id, label: o.label, branch,
      degree: o.degree ?? BRANCH_DEGREE[branch] ?? "B.Tech", year: o.year ?? 3, sem: o.sem ?? (o.year ?? 3) * 2 - 1,
      cgpaRaw: o.cgpa === undefined ? "8.0" : o.cgpa, stage: o.stage ?? "live", score: o.score === undefined ? 7.4 : o.score,
      seen: o.seen ?? {}, minutes: o.minutes ?? [], rawAcademics: o.rawAcademics ?? null, expectCgpa: o.expectCgpa, email: email(`stu-${key}`),
      claimed: Boolean(o.claimed), leftDays: o.leftDays ?? null, otwOff: Boolean(o.otwOff), noApprovalKey: Boolean(o.noApprovalKey), twoRows: Boolean(o.twoRows),
      loginPassword: Boolean(o.loginPassword), notes: o.notes ?? "",
    };
    if (s.expectCgpa === undefined) s.expectCgpa = s.cgpaRaw === null ? null : Number(s.cgpaRaw);
    students.push(s);
    return s;
  };

  // C1 / Jaipur. CGPA boundary matrix: same degree, year, branch, verified, in the pool: only the CGPA differs.
  const MATRIX = [["m-700", "7.00", 7.4], ["m-699", "6.99", 6.2], ["m-690", "6.90", 5.1], ["m-701", "7.01", 8.3], ["m-750", "7.50", 9.1], ["m-849", "8.49", 7.9], ["m-850", "8.50", 8.6], ["m-920", "9.20", 9.6]];
  const seenFor = { "m-700": { user: -30_000, college: -30_000 }, "m-701": { user: -5 * MIN }, "m-750": { college: -2 * DAY }, "m-849": { user: -5 * MIN, college: -3 * DAY }, "m-850": { college: -7 * DAY }, "m-920": { user: -40 * DAY } };
  for (const [k, cg, score] of MATRIX) stu(k, { college: "jaipur", label: `CGPA ${cg}`, cgpa: cg, score, seen: seenFor[k] ?? {}, minutes: k === "m-700" || k === "m-701" ? [-3 * DAY, -3 * DAY + MIN, -3 * DAY + 2 * MIN] : [] });
  stu("m-null", { college: "jaipur", label: "CGPA NULL", cgpa: null, score: 6.8 }); // no score key at all
  stu("m-zero", { college: "jaipur", label: "CGPA 0.0", cgpa: "0", score: 4.2, loginPassword: true });
  // Edge raws (B12 parity). expectCgpa = what the college SQL (cgpaSqlText) must return, so the dry run can prove it on the live database.
  stu("e-6995", { college: "jaipur", label: "CGPA raw 6.995", cgpa: "6.995", expectCgpa: 7, score: 6.5, notes: "SQL rounds half up to 7.00: passes a 7.00 cut-off; raw value is below it" });
  stu("e-7996", { college: "jaipur", label: "CGPA raw 7.996", cgpa: "7.996", expectCgpa: 8, score: 6.5 });
  stu("e-slash", { college: "jaipur", label: "CGPA raw 8.5 over 10", cgpa: "8.5/10", expectCgpa: null, score: 6.5, notes: "SQL cannot read it (NULL); the employer filter reads 8.5" });
  stu("e-space", { college: "jaipur", label: "CGPA raw ' 8.5'", cgpa: " 8.5", expectCgpa: null, score: 6.5 });
  stu("e-legacy", { college: "jaipur", label: "CGPA legacy key only", cgpa: null, rawAcademics: { cgpa: "8.5", scoreType: "cgpa" }, expectCgpa: null, score: 6.5, notes: "academics.cgpa only: NULL for the college SQL, 8.5 for onboarding code" });
  // Compound failures at CGPA 8.8, for the drive "compound-8.8" (minCgpa 8.5, year 3, degree B.Tech).
  stu("c88-ok", { college: "jaipur", label: "CGPA 8.8 all rules met", cgpa: "8.8", score: 8.2, seen: { user: -90 * MIN, showActivity: false } });
  stu("c88-degree", { college: "jaipur", label: "CGPA 8.8 wrong degree", cgpa: "8.8", branch: "BBA", score: 8.2 });
  stu("c88-year", { college: "jaipur", label: "CGPA 8.8 wrong year", cgpa: "8.8", year: 2, score: 8.2 });
  stu("c88-both", { college: "jaipur", label: "CGPA 8.8 wrong degree and year", cgpa: "8.8", branch: "BBA", year: 2, score: 8.2 });
  stu("c88-unverified", { college: "jaipur", label: "CGPA 8.8 waiting for approval", cgpa: "8.8", claimed: true, score: 8.2 });
  stu("c88-left", { college: "jaipur", label: "CGPA 8.8 left the college", cgpa: "8.8", leftDays: 4, score: 8.2 });
  stu("c88-excluded", { college: "jaipur", label: "CGPA 8.8 removed by officer", cgpa: "8.8", score: 8.2 });
  stu("c88-final", { college: "jaipur", label: "CGPA 8.8 final year", cgpa: "8.8", year: 4, sem: 7, score: 8.4 });
  // Pipeline states (readiness reasons, first one wins).
  stu("p-incomplete", { college: "jaipur", label: "State profile incomplete", stage: "incomplete", score: 5.8 });
  stu("p-checks", { college: "jaipur", label: "State Findtern check pending", stage: "checks_pending", score: 7.0, seen: { college: -20 * MIN } });
  stu("p-rejected", { college: "jaipur", label: "State rejected", stage: "rejected", score: 3.6 });
  stu("p-ai", { college: "jaipur", label: "State AI interview pending", stage: "ai_pending", score: null, aiStatus: "waiting" });
  stu("p-otwoff", { college: "jaipur", label: "State open to work OFF", otwOff: true, score: 7.7 });
  stu("p-verified", { college: "jaipur", label: "State verified open to work ON", score: 8.0, loginPassword: true, seen: { user: -30_000, college: -30_000 } });
  stu("p-hidden", { college: "jaipur", label: "State hidden by admin", stage: "hidden", score: 7.2 });
  stu("p-unpaid", { college: "jaipur", label: "State fee unpaid locked", stage: "unpaid", score: 7.2 }); // B1: locked students never write presence
  stu("p-frozen", { college: "jaipur", label: "State account frozen", stage: "frozen", score: 7.2 });
  stu("p-noapproval", { college: "jaipur", label: "State approval key absent", noApprovalKey: true, score: 7.2 }); // B7
  stu("p-multi", { college: "jaipur", label: "State rejected and OTW off", stage: "rejected", otwOff: true, score: 3.9 });
  stu("p-two", { college: "jaipur", label: "State two onboarding rows", twoRows: true, score: 7.5 }); // B11
  // C2 / Pune: AI interview spread (every status and rating band) + two ordinary students.
  const AI = [
    ["a-waiting", "waiting", null], ["a-pending", "pending", null], ["a-scheduled", "scheduled", null], ["a-sent", "sent", null], ["a-sent-old", "sent", null],
    ["a-done-hi", "completed", 9.6], ["a-done-latte", "completed", 8.1], ["a-done-mid", "completed", 7.9], ["a-done-lo", "completed", 3.2], ["a-done-zero", "completed", 0],
    ["a-missed", "missed", null], ["a-cancelled", "cancelled", null], ["a-noshow", "no_show", null], ["a-expired", "expired", null],
  ];
  AI.forEach(([k, st, score], i) => stu(k, {
    college: "pune", label: `AI ${st} ${score ?? "no score"}`, branch: ["ECE", "ME", "AI & DS", "CSE"][i % 4], year: 2 + (i % 3), cgpa: (6.5 + (i % 7) * 0.4).toFixed(1),
    stage: st === "completed" ? "live" : "ai_pending", score, aiStatus: st, seen: i % 3 === 0 ? { user: -(i + 1) * HOUR } : {},
  }));
  stu("pn-live", { college: "pune", label: "Pune verified student", branch: "ECE", year: 4, sem: 7, cgpa: "7.9", score: 8.0 });
  stu("pn-never", { college: "pune", label: "Pune never online", branch: "ME", year: 2, cgpa: "6.4", score: 6.1 });
  // C3 / Chennai and C4 / Lucknow.
  const CH = [["ch-bca1", "BCA", 1, "7.1"], ["ch-bba2", "BBA", 2, "7.6"], ["ch-cse3", "CSE", 3, "8.3"], ["ch-cse4", "CSE", 4, "8.9"], ["ch-ece4", "ECE", 4, "6.8"], ["ch-me3", "ME", 3, "7.4"], ["ch-ai4", "AI & DS", 4, "9.1"], ["ch-bba3", "BBA", 3, "8.0"]];
  CH.forEach(([k, br, yr, cg], i) => stu(k, { college: "chennai", label: `Chennai ${br} year ${yr}`, branch: br, year: yr, sem: yr * 2 - 1, cgpa: cg, score: 6 + (i % 4), seen: i % 2 ? { college: -(i + 1) * 20 * MIN } : {} }));
  stu("lk-1", { college: "lucknow", label: "Lucknow student one", branch: "ME", year: 3, cgpa: "7.2", score: 6.9 });
  stu("lk-2", { college: "lucknow", label: "Lucknow student two", branch: "CSE", year: 4, cgpa: "8.1", score: 7.6, seen: { college: -10 * DAY } });
  stu("lk-3", { college: "lucknow", label: "Lucknow never online", branch: "BCA", year: 2, cgpa: "7.0", score: 6.2 });

  const byKey = Object.fromEntries(students.map((s) => [s.key, s]));

  /* write the per-student rows */
  const paidAt = iso(-30 * DAY);
  for (const s of students) {
    const c = college[s.college];
    const profileDone = s.stage !== "incomplete"; // "incomplete" = interview taken, profile left unfinished
    const interviewed = s.score !== null; // a score exists (0 counts: it is scored, just not visible to employers)
    const paid = s.stage !== "unpaid";
    const approval = s.noApprovalKey ? undefined
      : s.stage === "checks_pending" || s.stage === "incomplete" ? "Pending"
      : s.stage === "rejected" ? "Rejected"
      : interviewed ? "Approved" : undefined;
    const academics = s.rawAcademics ?? {
      level: "bachelors", ...(s.cgpaRaw === null ? {} : { score: s.cgpaRaw, scoreType: "cgpa" }), degree: s.degree, status: "Pursuing",
      startYear: String(2027 - s.year), endYear: String(2031 - s.year), currentSemester: String(s.sem), institution: c.name, certifications: [],
      specialization: s.branch, marksheetUploads: [], professionalCourses: [],
    };
    Object.assign(academics, {
      level: "bachelors", degree: s.degree, status: "Pursuing", startYear: String(2027 - s.year), endYear: String(2031 - s.year), currentSemester: String(s.sem),
      institution: `${c.name} [${TAG}]`, specialization: s.branch,
      ...(profileDone ? { semesterProofUploads: Object.fromEntries([...Array.from({ length: Math.max(0, s.sem - 1) }, (_, j) => `marksheet-${j + 1}`), "college-id"].map((k) => [k, { name: `qa-seed-${s.n}-${k}.png`, type: "image/png", size: 1200 }])) } : {}),
    });
    const ratings = interviewed ? ratingsFor(s.score) : null;
    const extra = {
      qaSeed: TAG,
      ...(paid ? { payment: { isPaid: true, paidAt, gateway: "qa_seed", orderId: `qa_seed_${s.n}`, paymentId: null, finalAmountMinor: 0 } } : {}),
      ...(interviewed ? { ratings, findternScore: s.score, ...(s.n % 3 === 0 ? { aiFeedbackLink: "https://example.invalid/qa-seed/ai-report.pdf" } : {}) } : {}),
      ...(approval ? { approvalStatus: approval } : {}),
      ...(approval === "Approved" ? { approvedAt: iso(-20 * DAY), approvedBy: "qa-seed" } : {}),
      academics,
      ...(approval === "Approved" ? { cgpaVerification: { status: "verified", claimedScore: s.cgpaRaw ?? "", scoreType: "cgpa", semester: s.sem, requestedAt: iso(-30 * DAY), decidedAt: iso(-25 * DAY), decidedBy: "qa-seed" } } : {}),
      ...(approval === "Pending" && s.stage === "checks_pending" ? { cgpaVerification: { status: "pending", claimedScore: s.cgpaRaw ?? "", scoreType: "cgpa", semester: s.sem, requestedAt: iso(-2 * DAY) } } : {}),
      ...(profileDone ? {
        languages: [{ id: "lang-en", language: "english", level: "professional", read: "yes", write: "yes", speak: "yes" }, { id: "lang-hi", language: "hindi", level: "native", read: "yes", write: "yes", speak: "yes" }],
        extracurricular: [{ id: "act-1", activity: "Chess", level: "Intermediate" }],
        // The profile form insists on an Indian (+91) emergency number; 60000nnnnn is a made-up, never-dialled value (no SMS or call code exists).
        emergencyPhone: `60000${pad(s.n, 5)}`, emergencyCountryCode: "+91", secondPocPhone: null, secondPocCountryCode: "+91",
        bankDetails: { bankName: "QA Seed Bank", ifscCode: "SEED0000001", accountNumber: `7000${pad(s.n, 8)}`, accountHolderName: `Test ${s.label}`, upiId: null },
        ndaAcceptedAt: iso(-35 * DAY), profileSubmittedAt: iso(-35 * DAY + s.n * HOUR),
      } : {}),
      openToWork: !(s.otwOff),
      ...(s.stage === "hidden" ? { hiddenByAdmin: true } : {}),
    };
    add("users", {
      id: s.id, first_name: `Test ${s.label}`, last_name: TAG, email: s.email, email_verified: true, is_active: true,
      country_code: "+000", phone_number: phone(), password: s.loginPassword ? login("student", s.key, s.email, `stu-${s.key}`) : NON_LOGIN,
      agreed_to_terms: true, role: "intern", profile_visibility: s.stage === "hidden" ? "hidden" : "live",
      terms_accepted_version: TERMS_VERSION, terms_accepted_at: iso(-40 * DAY),
      ...(s.stage === "frozen" ? { frozen_at: iso(-3 * DAY), frozen_reason: `QA seed: account on hold [${TAG}]` } : {}),
      created_at: iso(-(70 - (s.n % 40)) * DAY),
    });
    const onboardingRow = (suffix, e, createdOff) => add("intern_onboarding", {
      id: id("onboarding", `${s.key}${suffix}`), user_id: s.id, pin_code: c.pin, state: c.state, city: c.city,
      aadhaar_number: profileDone && !suffix ? `7770${pad(s.n, 8)}` : null, pan_number: profileDone && !suffix ? `QASED${pad(s.n, 4)}Q` : null,
      bio: `Year ${s.year} ${s.branch} student. QA seed row: not a real person.`, experience_json: [], skills: ["React", "SQL", "Python", "TypeScript"],
      location_types: s.n % 2 ? ["remote", "hybrid"] : ["onsite", "hybrid"], preferred_locations: [c.city], has_laptop: true,
      preview_summary: `${c.name}, ${s.branch}, year ${s.year}.`, extra_data: e, created_at: iso(createdOff), updated_at: iso(createdOff),
    });
    if (s.twoRows) onboardingRow("-old", { qaSeed: TAG, academics: { level: "bachelors", score: "5.5", scoreType: "cgpa", degree: s.degree, status: "Pursuing" }, openToWork: true }, -90 * DAY);
    onboardingRow("", extra, -35 * DAY + s.n * HOUR);
    if (profileDone) add("intern_document", { id: id("doc", s.key), user_id: s.id, profile_photo_name: "qa-seed-photo.png", profile_photo_type: "image/png", profile_photo_size: 1200, pan_image_name: "qa-seed-pan.png", pan_image_type: "image/png", pan_image_size: 1200, created_at: iso(-35 * DAY), updated_at: iso(-35 * DAY) });
    add("college_memberships", {
      id: id("membership", s.key), user_id: s.id, college_id: c.id, status: s.claimed ? "claimed" : "verified", verified_by: s.claimed ? null : "roster",
      year: s.year, branch: s.branch, joined_at: iso(-(60 - (s.n % 30)) * DAY), ...(s.leftDays ? { left_at: iso(-s.leftDays * DAY) } : {}),
    });
    add("college_roster", { id: id("roster", s.key), college_id: c.id, email: s.email, name: `Test ${s.label} ${TAG}`, roll_no: `QS${2026 - s.year}${pad(s.n, 4)}`, year: s.year, branch: s.branch, phone: `0000${pad(s.n, 6)}`, created_at: iso(-60 * DAY) });
    // presence: never online = no row in either table.
    if (s.seen.college !== undefined) add("college_presence", { user_id: s.id, college_id: c.id, last_seen_at: iso(s.seen.college) });
    if (s.seen.user !== undefined) add("user_presence", { user_id: s.id, last_seen_at: iso(s.seen.user), show_activity: s.seen.showActivity !== false });
    for (const m of s.minutes) add("presence_minutes", { user_id: s.id, minute: new Date(Math.floor((now + m) / MIN) * MIN).toISOString() });
  }
  // Roster-only people (on the officer's list, not on Findtern), and a CSV-ready sample lives in sample-roster.csv.
  for (let i = 1; i <= 3; i++) add("college_roster", { id: id("roster", `notjoined-${i}`), college_id: college.jaipur.id, email: email(`notjoined-${i}`), name: `Test Not Joined ${i} ${TAG}`, roll_no: `QS-NJ-${i}`, year: 2 + (i % 3), branch: "CSE", phone: `0000${pad(700 + i, 6)}`, created_at: iso(-20 * DAY) });

  /* ── drives ─────────────────────────────────────────────────────────── */
  const tokens = []; // {drive, state, token}: credentials file only
  const D = {};
  const drive = (key, o) => {
    const did = id("drive", key);
    const token = createHmac("sha256", seedKey).update(`${TAG}:drive-token:${key}`).digest("base64url");
    const row = add("college_drives", {
      id: did, college_id: college[o.college].id, title: `${o.title} [${TAG}]`, kind: o.kind ?? "internship", audience: o.audience ?? "any",
      description: "QA seed drive. Not a real campus drive.", starts_at: iso(o.start), ends_at: iso(o.end), eligibility: o.elig ?? {},
      include_user_ids: (o.include ?? []).map((k) => byKey[k].id), exclude_user_ids: (o.exclude ?? []).map((k) => byKey[k].id),
      invited_employers: (o.invited ?? []).map((k) => ({ company: `${emp[k].company} [${TAG}]`, email: email(`emp-${k}`), name: emp[k].name })),
      token_hash: createHash("sha256").update(token, "utf8").digest("hex"), link_key: null, ...(o.revoked !== undefined ? { revoked_at: iso(o.revoked) } : {}),
      created_by: college[o.college].adminId ?? adminId, created_at: iso(o.start - 3 * DAY), updated_at: iso(o.start - 3 * DAY),
    });
    D[key] = { ...o, id: did, row, token };
    tokens.push({ drive: key, state: o.state, college: o.college, token, path: `/drive/${token}` });
    for (const [ek, st, via] of o.employers ?? []) {
      add("college_drive_employers", {
        id: id("driveemp", `${key}-${ek}`), drive_id: did, employer_id: emp[ek].id, joined_at: iso(o.start + 2 * HOUR), status: st ?? "joined", via: via ?? "link",
        ...(st === "exited" ? { exited_at: iso(o.start + 2 * DAY) } : {}), ...(st === "completed" ? { completed_at: iso(o.end) } : {}),
      });
    }
    return D[key];
  };
  // The magic link is the drive link: valid = live window, expired = ended, revoked = revoked_at set. There is no "used" state.
  drive("cgpa-7", { college: "jaipur", title: "Drive CGPA min 7.00", state: "live", start: -2 * DAY, end: 5 * DAY, elig: { minCgpa: 7 }, employers: [["acme"], ["bolt", "joined", "invite"]], invited: ["acme", "bolt", "delta"] });
  drive("cgpa-8.5", { college: "jaipur", title: "Drive CGPA min 8.5", state: "live", start: -2 * DAY, end: 5 * DAY, elig: { minCgpa: 8.5 }, employers: [["acme"]], invited: ["acme"] });
  drive("cgpa-none", { college: "jaipur", title: "Drive no CGPA rule", state: "live", start: -2 * DAY, end: 5 * DAY, elig: {}, employers: [["bolt"], ["cedar", "joined", "auto"]] });
  drive("cgpa-0", { college: "jaipur", title: "Drive CGPA min 0", state: "live", start: -2 * DAY, end: 5 * DAY, elig: { minCgpa: 0 }, employers: [["acme"]] });
  drive("compound-8.8", { college: "jaipur", title: "Drive compound 8.5 year 3 B.Tech", state: "live", start: -1 * DAY, end: 6 * DAY, elig: { minCgpa: 8.5, years: [3], degrees: ["B.Tech"] }, exclude: ["c88-excluded"], employers: [["acme"]] });
  drive("hand-picks", { college: "jaipur", title: "Drive hand picks over 9.5", state: "live", start: -1 * DAY, end: 6 * DAY, elig: { minCgpa: 9.5 }, include: ["m-690", "c88-unverified"], employers: [["bolt"]] });
  drive("ft-live", { college: "jaipur", title: "Drive full-time final year 7.0", state: "live", kind: "full_time", audience: "tech", start: -1 * DAY, end: 6 * DAY, elig: { minCgpa: 7, years: [4] }, employers: [["acme"], ["cedar"]] });
  drive("upcoming", { college: "jaipur", title: "Drive upcoming 7.5", state: "upcoming", start: 3 * DAY, end: 10 * DAY, elig: { minCgpa: 7.5 }, invited: ["acme", "cedar"] });
  drive("ended-past", { college: "jaipur", title: "Drive past (completed) 8.0", state: "ended", start: -27 * DAY, end: -20 * DAY, elig: { minCgpa: 8, degrees: ["B.Tech"] }, employers: [["acme", "completed"], ["bolt", "exited"], ["cedar", "completed"]], invited: ["acme", "bolt", "cedar", "delta"] });
  drive("revoked", { college: "jaipur", title: "Drive revoked", state: "revoked", start: -10 * DAY, end: 10 * DAY, revoked: -5 * DAY, elig: { minCgpa: 6 }, employers: [["acme", "completed"]] });
  drive("ft-ended", { college: "jaipur", title: "Drive full-time ended", state: "ended", kind: "full_time", start: -40 * DAY, end: -33 * DAY, elig: { years: [4] }, employers: [["cedar", "completed"]] });
  drive("pune-live", { college: "pune", title: "Pune drive live 7.0", state: "live", start: -2 * DAY, end: 5 * DAY, elig: { minCgpa: 7 }, employers: [["bolt"]] });
  drive("pune-upcoming", { college: "pune", title: "Pune drive upcoming", state: "upcoming", start: 5 * DAY, end: 12 * DAY, elig: {} });
  drive("chennai-ft", { college: "chennai", title: "Chennai full-time live", state: "live", kind: "full_time", start: -1 * DAY, end: 6 * DAY, elig: { minCgpa: 8, years: [4] }, employers: [["cedar"]] });
  drive("chennai-past", { college: "chennai", title: "Chennai drive past", state: "ended", start: -30 * DAY, end: -23 * DAY, elig: {}, employers: [["bolt", "completed"]] });
  drive("lucknow-upcoming", { college: "lucknow", title: "Lucknow drive upcoming", state: "upcoming", start: 2 * DAY, end: 9 * DAY, elig: {} });

  // Online time inside the past drive window: some students have minutes, most have none ("never online during the drive").
  for (const k of ["m-920", "m-850", "c88-ok"]) {
    const base = -26 * DAY + 10 * HOUR;
    for (let i = 0; i < 12; i++) add("presence_minutes", { user_id: byKey[k].id, minute: new Date(Math.floor((now + base + i * MIN) / MIN) * MIN).toISOString() });
  }

  /* ── shortlists and call requests (all in the past or answered: nothing asks a student to act) ── */
  const sl = (dk, ek, sk) => add("college_drive_shortlist", { id: id("shortlist", `${dk}-${ek}-${sk}`), drive_id: D[dk].id, employer_id: emp[ek].id, user_id: byKey[sk].id, created_at: iso(-20 * HOUR) });
  for (const k of ["m-701", "m-750", "m-849", "m-850", "m-920"]) sl("cgpa-7", "acme", k);
  sl("cgpa-7", "bolt", "m-750");
  for (const k of ["m-850", "m-920"]) sl("cgpa-8.5", "acme", k);
  sl("ft-live", "acme", "c88-final");
  const meeting = (dk, ek, sk, status, startOff) => add("college_drive_meetings", {
    id: id("meeting", `${dk}-${ek}-${sk}-${status}`), drive_id: D[dk].id, employer_id: emp[ek].id, user_id: byKey[sk].id, starts_at: iso(startOff), status,
    meeting_link: status === "accepted" ? "https://example.invalid/qa-seed/meet" : null, ...(status === "requested" ? {} : { responded_at: iso(startOff - 8 * MIN) }), created_at: iso(startOff - 10 * MIN),
  });
  meeting("cgpa-7", "acme", "m-701", "accepted", -6 * HOUR);
  meeting("cgpa-7", "acme", "m-750", "declined", -5 * HOUR);
  meeting("cgpa-7", "bolt", "m-849", "expired", -4 * HOUR);
  meeting("cgpa-7", "acme", "m-850", "cancelled", -3 * HOUR);
  meeting("cgpa-7", "acme", "m-920", "requested", -2 * HOUR); // lapsed: nobody answered it
  meeting("ft-live", "acme", "c88-final", "accepted", -8 * HOUR);

  /* ── interviews (employer meetings) and AI interviews ── */
  const iv = (key, o) => {
    const row = add("interviews", {
      id: id("interview", key), employer_id: o.employer, intern_id: byKey[o.student].id, project_id: o.project ?? null, status: o.status,
      slot1: iso(o.slot), slot2: iso(o.slot + DAY), slot3: iso(o.slot + 2 * DAY), selected_slot: o.selected ?? null, timezone: "Asia/Kolkata",
      meeting_link: o.link ?? null, notes: `${o.notes ?? "QA seed interview."} [${TAG}]`, proposed_by: o.by ?? "employer", round: 1,
      ...(o.cancelledBy ? { cancelled_by: o.cancelledBy, cancel_reason: o.cancelReason ?? "Schedule clash" } : {}), created_at: iso(o.created ?? o.slot - 3 * DAY), updated_at: iso(o.created ?? o.slot - 3 * DAY),
    });
    return row.id;
  };
  const acme = emp.acme, bolt = emp.bolt, cedar = emp.cedar;
  // Employer interviews. "scheduled" slots are 4+ days out so the daily reminder job (24h/12h/1h windows) does not fire for them on seed day.
  const ivScheduled = iv("emp-scheduled", { employer: acme.id, student: "m-750", project: acme.project.intern, status: "scheduled", slot: 4 * DAY, selected: 1, link: "https://example.invalid/qa-seed/interview" });
  iv("emp-completed", { employer: acme.id, student: "m-849", project: acme.project.intern, status: "completed", slot: -6 * DAY, selected: 1, notes: "Clear communicator." });
  iv("emp-missed", { employer: bolt.id, student: "m-701", project: bolt.project.intern, status: "missed", slot: -5 * DAY, selected: 1 });
  iv("emp-cancelled", { employer: bolt.id, student: "m-850", project: bolt.project.intern, status: "cancelled", slot: 6 * DAY, cancelledBy: "employer", cancelReason: "Role on hold" });
  iv("emp-noshow", { employer: cedar.id, student: "c88-final", project: cedar.project.ft, status: "no_show", slot: -4 * DAY, selected: 1 });
  iv("emp-expired", { employer: acme.id, student: "m-920", project: acme.project.intern, status: "expired", slot: -8 * DAY });
  iv("emp-pending", { employer: acme.id, student: "c88-ok", project: acme.project.intern, status: "pending", slot: 8 * DAY });
  // AI interviews (employer id 'admin' is the legacy AI employer row the live database already has).
  for (const [k, st] of AI) {
    const s = byKey[k];
    const old = k === "a-sent-old";
    const slotOff = st === "scheduled" ? 5 * DAY : -3 * DAY;
    const aiId = iv(`ai-${k}`, {
      employer: "admin", student: k, status: st, slot: slotOff, selected: ["scheduled", "sent", "completed", "missed", "no_show"].includes(st) ? 1 : null,
      link: ["scheduled", "sent"].includes(st) ? "https://example.invalid/qa-seed/ai-interview" : null, notes: `QA seed AI interview ${st}.`, created: old ? -12 * DAY : -3 * DAY,
      ...(st === "cancelled" ? { cancelledBy: "intern", cancelReason: "Not available" } : {}),
    });
    s.aiId = aiId;
    if (["scheduled", "sent"].includes(st)) add("admin_audit_log", { id: id("audit", `ai-link-${k}`), admin_id: adminId, action: "interview.ai_link_added", target_type: "interview", target_id: aiId, meta: { interviewId: aiId, qaSeed: TAG }, created_at: iso(old ? -12 * DAY : -3 * DAY) });
  }
  // p-ai (Jaipur) also has a waiting AI interview.
  iv("ai-p-ai", { employer: "admin", student: "p-ai", status: "waiting", slot: -1 * DAY, notes: "QA seed AI interview waiting." });

  /* ── proposals (offers) ── */
  const intern = (title, startOff, stipend, extra = {}) => ({
    qaSeed: TAG, jd: "<p>QA seed offer.</p>", mode: "remote", laptop: "candidate", shiftTo: "17:00", currency: "INR", duration: "3m", location: "Remote", timezone: "Asia/Kolkata",
    roleTitle: title, shiftFrom: "09:00", startDate: dateOnly(startOff * DAY), totalPrice: 24000, hourlyRate: 150, monthlyHours: 176, monthlyAmount: 26400, weeklySchedule: "mon_fri",
    workFromHomeDays: 0, paidLeavesPerMonth: 1, workFromOfficeDays: 0,
    // Intern-only pay. Must never reach an employer view (src/lib/employer-proposal-view.ts removes it).
    internStipendMonthly: stipend, ...extra,
  });
  const fullTime = (title, driveKey, ctc, startOff) => ({
    qaSeed: TAG, currency: "INR",
    fullTimeOffer: { driveId: D[driveKey].id, feeRate: 0.01, jobTitle: title, jobMode: "hybrid", jobLocationCity: "Jaipur", jobLocationState: "Rajasthan", timezone: "Asia/Kolkata", shiftFrom: "09:30", shiftTo: "18:30", ctcCurrency: "INR", annualCtc: ctc, startDate: dateOnly(startOff * DAY), createdAt: iso(-30 * HOUR) },
  });
  const prop = (key, o) => {
    const s = byKey[o.student];
    const pid = id("proposal", key);
    add("proposals", {
      id: pid, employer_id: emp[o.employer].id, intern_id: s.id, project_id: emp[o.employer].project[o.project], interview_id: o.interview ?? null, flow_type: o.interview ? "interview_first" : "direct",
      status: o.status, currency: "INR", offer_details: o.offer, ai_ratings: { communication: s.score ?? 0, coding: s.score ?? 0, aptitude: s.score ?? 0, overall: s.score ?? 0 },
      skills: ["React", "SQL"], created_at: iso(o.created ?? -2 * DAY), updated_at: iso(o.created ?? -2 * DAY), drive_id: D[o.drive].id, pricing_tier: "virtual_drive", discount_percent: 15, ppo_fee_percent: 1,
    });
    if (o.status === "withdrawn" && o.reason) add("proposal_withdrawals", { proposal_id: pid, reason: `${o.reason} [${TAG}]`, by_role: "employer", by_id: emp[o.employer].id, created_at: iso((o.created ?? -2 * DAY) + HOUR) });
    return pid;
  };
  // Starts of live offers are 14+ days out so the start-day expiry sweep leaves them alone. No "hired" row exists: hiring needs a paid order.
  prop("d7-sent", { student: "m-701", employer: "acme", project: "intern", drive: "cgpa-7", status: "sent", offer: intern("Frontend Intern", 20, 12000) });
  prop("d7-sent-bolt", { student: "c88-ok", employer: "bolt", project: "intern", drive: "cgpa-7", status: "sent", offer: intern("Data Intern", 21, 9000) });
  prop("d7-interview", { student: "m-750", employer: "acme", project: "intern", drive: "cgpa-7", status: "interview_scheduled", interview: ivScheduled, offer: intern("Frontend Intern", 22, 15000) });
  prop("d7-accepted", { student: "m-849", employer: "acme", project: "intern", drive: "cgpa-7", status: "accepted", offer: intern("Frontend Intern", 25, 14000, { acceptedAt: iso(-1 * DAY), termsAcceptedAt: iso(-1 * DAY) }) });
  prop("d7-rejected", { student: "m-850", employer: "bolt", project: "intern", drive: "cgpa-7", status: "rejected", offer: intern("Data Intern", 20, 10000, { declinedBy: "intern" }) });
  prop("d7-withdrawn", { student: "m-920", employer: "acme", project: "intern", drive: "cgpa-7", status: "withdrawn", reason: "Position filled internally", offer: intern("Frontend Intern", 20, 16000) });
  prop("d7-expired", { student: "m-700", employer: "acme", project: "intern", drive: "cgpa-7", status: "expired", offer: intern("Frontend Intern", -3, 11000, { expiredReason: "no_reply_past_start", expiredAt: iso(-2 * DAY) }), created: -9 * DAY });
  prop("d85-sent", { student: "m-850", employer: "acme", project: "intern", drive: "cgpa-8.5", status: "sent", offer: intern("Frontend Intern", 24, 15000) });
  prop("ft-sent", { student: "c88-final", employer: "acme", project: "ft", drive: "ft-live", status: "sent", offer: fullTime("Frontend Engineer", "ft-live", 600000, 60) });
  prop("ft-accepted", { student: "ch-cse4", employer: "cedar", project: "ft", drive: "chennai-ft", status: "accepted", offer: fullTime("Analyst", "chennai-ft", 720000, 70), created: -2 * DAY });
  prop("ft-rejected", { student: "ch-ai4", employer: "cedar", project: "ft", drive: "chennai-ft", status: "rejected", offer: { ...fullTime("Analyst", "chennai-ft", 800000, 70), declinedBy: "intern" } });
  // Past drive: expired and withdrawn reasons.
  prop("past-exp-unpaid", { student: "m-849", employer: "bolt", project: "intern", drive: "ended-past", status: "expired", offer: intern("Data Intern", -10, 9000, { expiredReason: "unpaid_past_start", expiredAt: iso(-9 * DAY) }), created: -24 * DAY });
  prop("past-exp-else", { student: "m-850", employer: "cedar", project: "ft", drive: "ended-past", status: "expired", offer: { ...fullTime("Analyst", "ended-past", 500000, -9), expiredReason: "accepted_elsewhere", expiredAt: iso(-8 * DAY) }, created: -24 * DAY });
  prop("past-exp-admin", { student: "m-920", employer: "acme", project: "intern", drive: "ended-past", status: "expired", offer: intern("Frontend Intern", -9, 13000, { expiredReason: "admin_closed", expiredAt: iso(-8 * DAY) }), created: -24 * DAY });
  prop("past-exp-withdrawn", { student: "m-750", employer: "acme", project: "intern", drive: "ended-past", status: "expired", offer: intern("Frontend Intern", -9, 13000, { expiredReason: "withdrawn", expiredAt: iso(-8 * DAY) }), created: -24 * DAY });
  prop("past-wd-reason", { student: "m-701", employer: "bolt", project: "intern", drive: "ended-past", status: "withdrawn", reason: "Budget on hold", offer: intern("Data Intern", -10, 9000), created: -25 * DAY });
  // Withdrawn by the project take-down: no proposal_withdrawals row (B24); the admin tracker names it "Project taken down by Findtern".
  prop("past-wd-takedown", { student: "m-690", employer: "bolt", project: "intern2", drive: "ended-past", status: "withdrawn", offer: intern("Marketing Intern", -10, 8000, { withdrawnBy: "admin" }), created: -25 * DAY });
  prop("past-wd-none", { student: "c88-ok", employer: "acme", project: "intern", drive: "ended-past", status: "withdrawn", reason: "No reason given", offer: intern("Frontend Intern", -10, 9000), created: -25 * DAY });

  /* ── admin data: follow-ups, nudges, contact messages ── */
  const fu = (key, type, target, status, note, calledOff, createdOff) => add("admin_follow_ups", { id: id("followup", key), target_type: type, target_id: target, status, note: `${note} [${TAG}]`, admin_id: adminId, created_at: iso(createdOff), called_at: calledOff === null ? null : iso(calledOff) });
  fu("s-700-c1", "student", byKey["m-700"].id, "call_1", "Reached, will complete profile", -4 * DAY, -4 * DAY);
  fu("s-699-c1", "student", byKey["m-699"].id, "call_1", "First call", -6 * DAY, -6 * DAY);
  fu("s-699-c2", "student", byKey["m-699"].id, "call_2", "Second call, confirmed", -2 * DAY, -2 * DAY);
  fu("s-690-c1", "student", byKey["m-690"].id, "call_1", "First call", -5 * DAY, -5 * DAY);
  fu("s-690-c1u", "student", byKey["m-690"].id, "call_1_undone", "Ticked by mistake", null, -4 * DAY);
  fu("s-null-c1", "student", byKey["m-null"].id, "call_1", "No CGPA on file, asked to add", -1 * DAY, -1 * DAY);
  fu("e-acme-c1", "employer", emp.acme.id, "call_1", "Intro call", -8 * DAY, -8 * DAY);
  fu("e-bolt-c1", "employer", emp.bolt.id, "call_1", "Intro call", -9 * DAY, -9 * DAY);
  fu("e-bolt-c2", "employer", emp.bolt.id, "call_2", "Follow-up call", -3 * DAY, -3 * DAY);
  const nudge = (key, recipientType, recipientId, title, off) => add("notifications", { id: id("notification", key), recipient_type: recipientType, recipient_id: recipientId, type: "nudge", title, message: "QA seed nudge. Not a real reminder.", data: { qaSeed: TAG }, is_read: false, created_at: iso(off) });
  nudge("n-s-699-a", "intern", byKey["m-699"].id, "Finish your profile", -6 * DAY);
  nudge("n-s-699-b", "intern", byKey["m-699"].id, "Finish your profile (again)", -2 * DAY);
  nudge("n-s-null", "intern", byKey["m-null"].id, "Add your CGPA", -1 * DAY);
  nudge("n-e-delta", "employer", emp.delta.id, "Join the campus drive", -3 * DAY);
  const cn = (key, collegeKey, sk, kind, off) => add("college_nudges", { id: id("collegenudge", key), college_id: college[collegeKey].id, admin_id: college[collegeKey].adminId, user_id: byKey[sk].id, kind, created_at: iso(off) });
  cn("cn-online", "jaipur", "m-699", "online", -3 * DAY);
  cn("cn-offer", "jaipur", "m-849", "offer", -2 * DAY);
  cn("cn-interview", "jaipur", "m-750", "interview", -2 * DAY);
  cn("cn-meeting", "jaipur", "m-920", "meeting", -1 * DAY);
  cn("cn-meeting-rem", "jaipur", "m-920", "meeting_reminder", -20 * HOUR);
  cn("cn-otw", "jaipur", "p-otwoff", "open_to_work", -1 * DAY);
  const cm = (key, o) => add("contact_messages", {
    id: id("contact", key), first_name: o.first, last_name: TAG, email: email(`contact-${key}`), phone: `0000${pad(600 + T.contact_messages.length, 6)}`, country_code: "+000",
    query_type: o.type ?? null, subject: `${o.subject} [${TAG}]`, message: o.message, is_read: Boolean(o.read), created_at: iso(o.off),
  });
  // Website form (no header), one per query type, mixed read/unread.
  cm("web-general", { first: "General", type: "general", subject: "General question", message: "Do you list remote internships?", off: -1 * DAY });
  cm("web-hiring", { first: "Hiring", type: "hiring", subject: "Hiring an intern", message: "We want to hire two interns.", off: -2 * DAY, read: true });
  cm("web-employer-legacy", { first: "Employer", type: "employer", subject: "Legacy employer type", message: "Old form value.", off: -9 * DAY, read: true });
  cm("web-intern", { first: "Intern", type: "intern", subject: "Looking for an internship", message: "How do I apply?", off: -3 * DAY });
  cm("web-college", { first: "College", type: "college", subject: "College partnership", message: "We would like to partner.", off: -4 * DAY });
  // In-app envelopes (header lines): reports and feedback from each role.
  cm("app-report-intern", { first: "Student", type: "intern", subject: "Problem report", message: `kind: report\nuserType: intern\nuserId: ${byKey["m-700"].id}\npageUrl: /intern/dashboard\nmessage:\nThe page did not load.`, off: -5 * DAY });
  cm("app-feedback-intern", { first: "Student", type: null, subject: "Feedback", message: `kind: feedback\nuserType: intern\nuserId: ${byKey["m-701"].id}\nmessage:\nLove the CGPA filter.`, off: -6 * DAY, read: true });
  cm("app-report-employer", { first: "Employer", type: null, subject: "Problem report", message: `kind: report\nuserType: employer\nuserId: ${emp.acme.id}\npageUrl: /employer/drives\nmessage:\nCannot see my drive.`, off: -2 * DAY });
  cm("app-feedback-employer", { first: "Employer", type: null, subject: "Feedback", message: `kind: feedback\nuserType: employer\nuserId: ${emp.bolt.id}\nmessage:\nNeed a CSV export.`, off: -7 * DAY, read: true });
  cm("app-report-college", { first: "College", type: null, subject: "Problem report", message: `kind: report\nuserType: college\nuserId: ${college.jaipur.adminId}\npageUrl: /college/drives\nmessage:\nRoster upload failed.`, off: -1 * DAY });
  cm("app-feedback-college", { first: "College", type: null, subject: "Feedback", message: `kind: feedback\nuserType: college\nuserId: ${college.pune.adminId}\nmessage:\nPlease add semester filter.`, off: -8 * DAY, read: true });
  cm("frozen-hire", { first: "Frozen", type: "frozen_hire", subject: "Frozen hire", message: "An employer asked about a frozen intern.", off: -3 * DAY });
  cm("hiring-fake-header", { first: "Fake header", type: "hiring", subject: "Body mentions userType", message: "Hello\nusertype: intern\nthis line is only text, the sender is an employer.", off: -2 * DAY }); // B27

  return { tables: T, tableOrder: TABLE_ORDER, students, college, emp, drives: D, logins, tokens, origin, adminId, AI, byKey };
}

/** The ids a plan inserts, per table: the manifest. presence_minutes lists its seeded user ids (it has no id of its own). */
export function manifestOf(plan) {
  const out = {};
  for (const t of plan.tableOrder) {
    const pk = pkOf(t);
    const ids = plan.tables[t].map((r) => r[pk]);
    out[t] = t === "presence_minutes" ? [...new Set(ids)] : ids;
  }
  return out;
}
