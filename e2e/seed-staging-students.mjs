#!/usr/bin/env node
/**
 * Wipe every student (users.role = 'intern') and everything that hangs off them, then seed 100 students spread over
 * every step of the journey, linked to the target's own employers, projects, colleges, college codes and drive.
 *
 *   node e2e/seed-staging-students.mjs --context ctx.json --out seed.sql --creds creds.json [--dry-run]
 *
 * --context  the "j" value of e2e/seed-staging-context.sql, run on the same database.
 * --out      the SQL file to run (one transaction). --dry-run ends it with an error that carries the checks, so the
 *            database rolls back and nothing is kept.
 * --creds    where the logins go (mode 0600, never in the repo).
 *
 * It writes no network calls and sends no mail: payments are plain rows (intern fee "razorpay"/"manual"/"free",
 * employer hires gateway "test"), exactly the shapes the app writes. Employers, projects, colleges, codes and drives
 * are kept; promo used_count is moved by the usages removed and added.
 */
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, chmodSync } from "node:fs";
import { hash } from "@node-rs/argon2";

import { isProfileSubmittedComplete } from "../src/lib/admin/profile-state.ts";
import { discountedMonthlyMinor } from "../src/lib/college/drive-pricing.ts";
import { acceptedLineCharge } from "../src/lib/accepted-charge.ts";
import { parseOffer } from "../src/lib/offer.ts";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const CTX = JSON.parse(readFileSync(arg("--context"), "utf8"));
const OUT = arg("--out");
const CREDS = arg("--creds");
const DRY = process.argv.includes("--dry-run");
if (!OUT || !CREDS) throw new Error("--out and --creds are required");

const TAG = "seed100";
const DOMAIN = "seed.findtern.test"; // .test never receives mail
const TERMS_VERSION = "2026-11-06"; // CURRENT_TERMS_VERSION in src/lib/terms.ts
const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;
const NOW = Date.now();
const iso = (off) => new Date(Math.round((NOW + off) / 1000) * 1000).toISOString().replace(".000Z", "Z");
const dateOnly = (off) => iso(off).slice(0, 10);
const pad = (n, w = 3) => String(n).padStart(w, "0");
/** Deterministic ids, rebuilt the same way in SQL (pg_temp.u) so the file only carries the short key. */
const KEY_OF = new Map();
const uuid = (k) => { const h = createHash("md5").update(`${TAG}:${k}`).digest("hex"); const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; KEY_OF.set(id, k); return id; };
const FEE = CTX.fee ?? 249900;
const CONSENT = CTX.consent ?? { v: "college-code-v1", h: "00033d1171173401d20b5162650ff631e0e9e00f9df299d03334e629f5409916", p: ["college_code_verification"] };
const ADMIN = CTX.admin;

/* ── reference data from the target ─────────────────────────────────── */
const DRIVE = CTX.drive;
const driveEmp = new Set(DRIVE?.employers ?? []);
const EMPLOYERS = CTX.employers.filter((e) => !/QA Test Company/i.test(e.co) && e.projects?.length);
const offDrive = EMPLOYERS.filter((e) => !driveEmp.has(e.id));
const onDrive = EMPLOYERS.filter((e) => driveEmp.has(e.id));
const byCollege = {};
for (const c of CTX.colleges) if (c.promo) byCollege[c.id] = c;
const COLLEGE_KEYS = { drive: DRIVE?.college, c2: null, c3: null, c4: null };
{
  const rest = CTX.colleges.filter((c) => c.promo && c.id !== DRIVE?.college).map((c) => c.id);
  [COLLEGE_KEYS.c2, COLLEGE_KEYS.c3, COLLEGE_KEYS.c4] = rest;
}
if (!DRIVE || !onDrive.length) throw new Error("context has no finished drive with completed employers");

/* ── people ─────────────────────────────────────────────────────────── */
const FIRST = ["Aarav", "Diya", "Ishaan", "Tanvi", "Vikram", "Sneha", "Aditya", "Pooja", "Siddharth", "Ananya", "Rishi", "Kavya", "Varun", "Rhea", "Arnav", "Tara", "Kabir", "Meera", "Karan", "Ishita",
  "Nikhil", "Prerna", "Dhruv", "Isha", "Aryan", "Aishwarya", "Dev", "Neha", "Samarth", "Shruti", "Tushar", "Pallavi", "Gaurav", "Simran", "Rahul", "Nandini", "Harsh", "Avani", "Manish", "Bhavna",
  "Akash", "Swati", "Suresh", "Divya", "Deepak", "Anushka", "Pranav", "Sanjana", "Yash", "Ritu"];
const LAST = ["Sharma", "Patel", "Iyer", "Reddy", "Nair", "Kulkarni", "Verma", "Bhatt", "Malhotra", "Menon", "Rao", "Joshi", "Deshmukh", "Choudhury", "Gupta", "Kapoor", "Chatterjee", "Mishra", "Mehta", "Bansal",
  "Aggarwal", "Pillai", "Pandey", "Singhania", "Mukherjee", "Saxena", "Chawla", "Bhatia", "Gowda", "Sengupta"];
const CITIES = [["Bengaluru", "Karnataka", "560001"], ["Mumbai", "Maharashtra", "400001"], ["Pune", "Maharashtra", "411001"], ["Delhi", "Delhi", "110001"], ["Hyderabad", "Telangana", "500001"],
  ["Chennai", "Tamil Nadu", "600001"], ["Kolkata", "West Bengal", "700001"], ["Ahmedabad", "Gujarat", "380001"], ["Kochi", "Kerala", "682001"], ["Jaipur", "Rajasthan", "302001"]];
const UNIS = [["IIT Bombay", "B.Tech", "Computer Science"], ["BITS Pilani", "B.E.", "Computer Science"], ["NIT Trichy", "B.Tech", "Information Technology"], ["DTU Delhi", "B.Tech", "Software Engineering"],
  ["VIT Vellore", "B.Tech", "Computer Science"], ["Christ University", "BCA", "Computer Applications"], ["PES University", "B.Tech", "Artificial Intelligence"], ["Anna University", "B.E.", "Computer Science"]];
const SKILLS = [["React", "TypeScript", "Tailwind CSS", "Next.js", "Redux"], ["Node.js", "PostgreSQL", "REST APIs", "Redis", "Docker"], ["Python", "SQL", "Pandas", "Scikit-Learn", "Power BI"],
  ["Figma", "Design Systems", "User Research", "Wireframing", "Prototyping"], ["Excel", "SQL", "Tableau", "Financial Modelling", "Python"]];

/**
 * The 100 steps, in order. `col` = which students of that step are college-code students (by index in the step):
 * drive = the drive's college, c2..c4 = the other colleges with a code. Everyone else is an individual account.
 */
const STEPS = [
  ["signup", 7, []],
  ["partial", 7, []],
  ["complete", 8, []],
  ["ai_unpaid", 5, []], // profile complete, activation fee not paid: no AI application (the apply route refuses unpaid, 402)
  ["ai_waiting", 4, ["c2", "c4"]],
  ["ai_sent", 4, ["drive", "c4"]],
  ["ai_scheduled", 3, ["c2"]],
  ["ai_expired", 3, ["c3"]],
  ["interviewed", 18, ["drive", "drive", "c2", "c2", "c2", "c3", "c3", "c3", "c4", "c4"]],
  ["offer_sent", 8, ["drive", "drive", "drive", "c2", "c4"]], // 0,1 = full-time drive offers; 2 = drive internship
  ["accepted", 5, ["drive", "c3", "c4"]], // 0 = full-time drive offer accepted
  ["rejected", 4, ["c2"]],
  ["expired", 3, ["c2"]],
  ["withdrawn", 3, ["c3"]],
  ["hired_int", 12, ["drive", "drive", "c2", "c2", "c3", "c3", "c4", "c4"]], // 0,1 = drive internships
  ["hired_ft", 3, ["drive", "drive", "drive"]], // full-time drive hires
  ["hired_both", 3, ["c4", null, "drive"]], // 0,1 = internship + PPO; 2 = internship elsewhere + full-time drive hire
];
const ORDER = STEPS.map((s) => s[0]);
const at = (step) => ORDER.indexOf(step);

const students = [];
{
  let n = 0;
  for (const [step, count, cols] of STEPS) {
    for (let i = 0; i < count; i++) {
      n++;
      const colKey = cols[i] ?? null;
      const collegeId = colKey ? COLLEGE_KEYS[colKey] : null;
      students.push({ n, step, i, collegeId, isDriveCollege: colKey === "drive" });
    }
  }
}
if (students.length !== 100) throw new Error(`plan has ${students.length} students`);

/* ── rows ───────────────────────────────────────────────────────────── */
const T = {};
const add = (table, row) => { (T[table] ??= []).push(row); return row; };

const password = `Seed#${randomBytes(4).toString("hex")}A1`;
const pwHash = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
const logins = [];
let offDriveTurn = 0;
const nextEmployer = () => offDrive[offDriveTurn++ % offDrive.length];
let driveTurn = 0;
const nextDriveEmployer = () => onDrive[driveTurn++ % onDrive.length];
const ftProject = (e) => e.projects.find((p) => p.ft) ?? e.projects[0];
const monthsOf = (d) => Number(String(d).replace(/\D/g, "")) || 3;

const withTotal = (o) => ({ ...o, totalPrice: o.monthlyAmount * monthsOf(o.duration) });
const internOffer = (title, startOff, stipend, extra = {}) => withTotal({
  jd: "<p>Own a small slice of the product. Weekly demos with the team.</p>", mode: "remote", laptop: "candidate", shiftTo: "18:00", currency: "INR", duration: "3m", location: "Remote",
  timezone: "Asia/Kolkata", roleTitle: title, shiftFrom: "09:00", startDate: dateOnly(startOff), hourlyRate: 150, monthlyHours: 176, monthlyAmount: 26400,
  weeklySchedule: "mon_fri", workFromHomeDays: 0, paidLeavesPerMonth: 1, workFromOfficeDays: 0, internStipendMonthly: stipend, ...extra,
});
const ftOffer = (title, ctc, startOff, from, extra = {}) => ({
  currency: "INR",
  fullTimeOffer: { ...from, jobTitle: title, jobMode: "hybrid", jobLocationCity: "Jaipur", jobLocationState: "Rajasthan", timezone: "Asia/Kolkata", shiftFrom: "09:30", shiftTo: "18:30",
    ctcCurrency: "INR", annualCtc: ctc, startDate: dateOnly(startOff), createdAt: iso(-6 * DAY) },
  ...extra,
});

const ratingsFor = (score) => {
  const c = (v) => Math.min(10, Math.max(3, Math.round(v * 10) / 10));
  return { aptitude: c(score + 0.3), interview: c(score - 0.2), communication: c(score + 0.4), coding: c(score - 0.4) };
};

const proposals = [];
function proposal(s, o) {
  const id = uuid(`proposal:${s.n}:${o.key}`);
  const drive = o.drive ? DRIVE.id : null;
  // Campus drive internship: the 15% is inside the offer, as buildOffer (lib/offer.ts) writes it; the order then charges totalPrice.
  if (drive && !o.offer.fullTimeOffer && o.offer.monthlyAmount) {
    const list = o.offer.monthlyAmount * 100;
    const monthly = discountedMonthlyMinor(list, 15);
    o.offer = { ...o.offer, listMonthlyAmount: list / 100, driveDiscountPercent: 15, monthlyAmount: monthly / 100, totalPrice: (monthly * monthsOf(o.offer.duration)) / 100 };
  }
  const fees = drive ? { pricing_tier: "virtual_drive", discount_percent: 15, ppo_fee_percent: "1" } : { pricing_tier: "standard", discount_percent: 0, ppo_fee_percent: "8.33" };
  const row = add("proposals", {
    id, employer_id: o.emp.id, intern_id: s.id, project_id: o.project.id, interview_id: o.interviewId ?? null, flow_type: o.interviewId ? "interview_first" : "direct", status: o.status, currency: "INR",
    offer_details: o.offer, ai_ratings: s.score ? { communication: s.ratings.communication, coding: s.ratings.coding, aptitude: s.ratings.aptitude, overall: s.score } : null,
    skills: s.skills.slice(0, 2), created_at: iso(o.created), updated_at: iso(o.updated ?? o.created), hired_at: o.hiredAt === undefined ? null : iso(o.hiredAt), drive_id: drive, ...fees,
  });
  proposals.push({ ...row, s, o });
  if (o.status === "withdrawn") add("proposal_withdrawals", { proposal_id: id, reason: o.reason ?? "Position filled internally", by_role: "employer", by_id: o.emp.id, created_at: iso(o.created + 2 * DAY) });
  return row;
}

function hirePayment(p) {
  const ft = p.offer_details.fullTimeOffer;
  let list, discount = 0;
  if (ft) {
    const rate = ft.baseProposalId ? (p.drive_id ? 0.01 : 0.0833) : 0.01;
    list = Math.round(ft.annualCtc * rate * 100);
  } else {
    // What checkout charges for an upfront hire: the offer's own total (the drive discount is already inside it).
    list = Math.round(p.offer_details.totalPrice * 100);
  }
  const computed = list - discount;
  const notes = {
    purpose: "employer_checkout", employerId: p.employer_id, paymentMode: "total", proposalIds: [p.id], dueProposalIds: [], firstMonthProposalIds: [], dueMonths: {},
    listAmountMinor: list, perHireFeeMinor: { [p.id]: 0 }, computedAmountMinor: computed, discountAmountMinor: discount, ...(discount ? { upfrontDiscountMinor: { [p.id]: discount } } : {}),
  };
  const orderId = `test_${uuid(`order:${p.id}`)}`;
  const paidAt = new Date(Date.parse(p.hired_at) - HOUR).toISOString();
  add("employer_payments", {
    id: uuid(`epay:${p.id}`), employer_id: p.employer_id, gateway: "test", order_id: orderId, payment_id: `test_pay_${uuid(`pay:${p.id}`).slice(0, 18)}`, amount_minor: computed, currency: "INR", status: "paid",
    raw: { notes, order: { id: orderId, amount: computed, currency: "INR", notes }, testMode: true }, paid_at: paidAt, created_at: paidAt, updated_at: paidAt,
  });
}

function aiInterview(s, status, o = {}) {
  const id = uuid(`ai:${s.n}`);
  const slot = o.slot ?? -20 * DAY;
  add("interviews", {
    id, employer_id: "admin", intern_id: s.id, project_id: null, status, slot1: iso(slot), slot2: iso(slot + DAY), slot3: iso(slot + 2 * DAY),
    selected_slot: ["scheduled", "completed", "missed", "sent"].includes(status) && o.selected !== false ? 1 : null, timezone: "Asia/Kolkata",
    meeting_link: o.link ? "https://meet.example.com/findtern-ai-interview" : null, notes: status === "completed" ? "AI interview finished; report attached." : null,
    created_at: iso(o.created ?? slot - 3 * DAY), updated_at: iso(o.updated ?? o.created ?? slot - 3 * DAY), proposed_by: "intern", round: 1,
    cancelled_by: null, cancel_reason: null,
  });
}

function employerMeeting(s, emp, project, status, slotOff, key) {
  const id = uuid(`meet:${s.n}:${key}`);
  add("interviews", {
    id, employer_id: emp.id, intern_id: s.id, project_id: project.id, status, slot1: iso(slotOff), slot2: iso(slotOff + DAY), slot3: iso(slotOff + 2 * DAY),
    selected_slot: status === "pending" ? null : 1, timezone: "Asia/Kolkata", meeting_link: status === "pending" ? null : "https://meet.example.com/findtern-employer-call",
    notes: status === "completed" ? "Good fundamentals, clear communicator." : null, created_at: iso(slotOff - 4 * DAY), updated_at: iso(status === "completed" ? slotOff + HOUR : slotOff - 3 * DAY),
    proposed_by: "employer", round: 1, cancelled_by: null, cancel_reason: null,
  });
  return id;
}

for (const s of students) {
  const k = s.n;
  s.id = uuid(`user:${k}`);
  s.first = FIRST[(k - 1) % FIRST.length];
  s.last = LAST[((k - 1) * 7 + Math.floor((k - 1) / FIRST.length) * 3) % LAST.length];
  s.email = `student${pad(k)}@${DOMAIN}`;
  const [city, state, pin] = CITIES[k % CITIES.length];
  const college = s.collegeId ? byCollege[s.collegeId] : null;
  const uni = UNIS[k % UNIS.length];
  s.skills = SKILLS[k % SKILLS.length];
  const stepAt = at(s.step);
  const finalYear = s.isDriveCollege && ["offer_sent", "accepted", "hired_ft", "hired_both"].includes(s.step);
  const year = finalYear ? 4 : 2 + (k % 3);
  const sem = finalYear ? 7 : year * 2 - 1;
  const cgpa = (6.4 + ((k * 37) % 33) / 10).toFixed(1);
  const created = -(75 - (k % 50)) * DAY;
  s.score = stepAt >= at("interviewed") ? Math.round((5 + ((k * 53) % 49) / 10) * 10) / 10 : null;
  s.ratings = s.score ? ratingsFor(s.score) : null;
  const profileDone = stepAt >= at("complete");
  const paid = stepAt >= at("ai_waiting");
  const sub = s.step === "interviewed" ? s.i : -1;
  const cgpaPending = sub >= 0 && sub <= 2;
  const otwOff = sub >= 3 && sub <= 5 ? [-40, -12, -5][sub - 3] : null;
  const hiddenByAdmin = sub === 6;
  logins.push({ n: k, name: `${s.first} ${s.last}`, email: s.email, step: s.step, college: college?.name ?? "" });

  add("users", {
    id: s.id, first_name: s.first, last_name: s.last, email: s.email, email_verified: true, is_active: true, country_code: "+91", phone_number: `70000${pad(k, 5)}`, password: pwHash,
    agreed_to_terms: true, role: "intern", profile_visibility: hiddenByAdmin ? "hidden" : "live", created_at: iso(created), terms_accepted_version: TERMS_VERSION, terms_accepted_at: iso(created),
  });
  if (s.step === "signup") continue;

  const academics = {
    level: "bachelors", qualificationLevel: "Bachelors", score: cgpa, scoreType: "cgpa", degree: uni[1], status: "Pursuing", startYear: String(2026 - year + 1), endYear: String(2030 - year + 1),
    currentSemester: String(sem), institution: college ? college.name : uni[0], certifications: [], specialization: uni[2], marksheetUploads: [], professionalCourses: [],
    ...(profileDone ? { semesterProofUploads: Object.fromEntries([...Array.from({ length: Math.max(0, sem - 1) }, (_, j) => `marksheet-${j + 1}`), "college-id"].map((key) => [key, { name: `${key}.png`, type: "image/png", size: 1200 }])) } : {}),
  };
  const payment = !paid ? null : college
    ? { isPaid: true, paidAt: iso(created + 2 * DAY), gateway: "free", orderId: `free_${college.promo.code}_${s.id}_x`, paymentId: `free_${college.promo.code}_${s.id}_x`, promoCode: college.promo.code, finalAmountMinor: 0, discountAmountMinor: FEE, originalAmountMinor: FEE }
    : { isPaid: true, paidAt: iso(created + 6 * DAY), gateway: k % 7 === 0 ? "manual" : "razorpay", orderId: `order_${TAG}_${pad(k)}`, paymentId: `pay_${TAG}_${pad(k)}`, promoCode: null, finalAmountMinor: FEE, discountAmountMinor: 0, originalAmountMinor: FEE };
  const approved = s.score !== null && !cgpaPending;
  const extra = {
    ...(college ? { accountType: "college" } : profileDone ? { accountType: "individual" } : {}),
    ...(payment ? { payment } : {}),
    ...(s.score !== null ? { ratings: s.ratings, findternScore: s.score, ...(k % 3 === 0 ? { aiFeedbackLink: "https://example.com/findtern-ai-report.pdf" } : {}) } : {}),
    ...(s.score !== null ? { approvalStatus: approved ? "Approved" : "Pending" } : {}),
    ...(approved ? { approvedAt: iso(-18 * DAY), approvedBy: ADMIN } : {}),
    academics,
    ...(approved ? { cgpaVerification: { status: "verified", claimedScore: cgpa, scoreType: "cgpa", semester: sem, requestedAt: iso(-28 * DAY), decidedAt: iso(-24 * DAY), decidedBy: ADMIN } } : {}),
    ...(cgpaPending ? { cgpaVerification: { status: "pending", claimedScore: cgpa, scoreType: "cgpa", semester: sem, requestedAt: iso(-(2 + sub) * DAY) } } : {}),
    ...(profileDone ? {
      languages: [{ id: "lang-en", language: "english", level: "professional", read: "yes", write: "yes", speak: "yes" }, { id: "lang-hi", language: "hindi", level: "native", read: "yes", write: "yes", speak: "yes" }],
      extracurricular: [{ id: "act-1", activity: ["Chess", "Cricket", "Debate", "Photography", "Robotics club"][k % 5], level: "Intermediate" }],
      bankDetails: { bankName: "State Bank of India", ifscCode: "SBIN0001234", accountNumber: `3000${pad(k, 8)}`, accountHolderName: `${s.first} ${s.last}`, upiId: null },
      ndaAcceptedAt: iso(created + 3 * DAY), profileSubmittedAt: iso(created + 4 * DAY),
    } : {}),
    openToWork: otwOff === null,
    ...(otwOff !== null ? { hiddenAt: iso(otwOff * DAY) } : {}),
    ...(hiddenByAdmin ? { hiddenByAdmin: true } : {}),
  };
  add("intern_onboarding", {
    id: uuid(`onboarding:${k}`), user_id: s.id, linkedin_url: null, pin_code: pin, state, city,
    aadhaar_number: profileDone ? `5${pad(k, 11)}` : null, pan_number: profileDone ? `ABCPS${pad(k, 4)}K` : null,
    bio: `${uni[2]} student. Builds small projects in ${s.skills.slice(0, 3).join(", ")}.`, experience_json: [],
    skills: profileDone ? s.skills.slice(0, 4 + (k % 2)) : s.skills.slice(0, 2), location_types: profileDone ? (k % 2 ? ["remote", "hybrid"] : ["onsite", "hybrid"]) : [],
    preferred_locations: profileDone ? [city] : [], has_laptop: profileDone ? true : null, preview_summary: `${college ? college.name : uni[0]}, ${uni[1]} ${uni[2]}.`, extra_data: extra,
    created_at: iso(created + HOUR), updated_at: iso(created + 4 * DAY),
  });
  if (profileDone) add("intern_document", { id: uuid(`doc:${k}`), user_id: s.id, profile_photo_name: "photo.png", profile_photo_type: "image/png", profile_photo_size: 1200, pan_image_name: "pan.png", pan_image_type: "image/png", pan_image_size: 1200, created_at: iso(created + 3 * DAY), updated_at: iso(created + 3 * DAY) });
  s._extra = extra;
  s._docs = { hasPhoto: profileDone, hasPanImage: profileDone, hasAadhaarImage: false, collegeVerified: Boolean(college) };

  // Fee and college code.
  if (payment) {
    if (college) {
      const consentId = uuid(`consent:${k}`);
      add("intern_payments", { id: uuid(`ipay:${k}`), intern_id: s.id, gateway: "free", order_id: payment.orderId, payment_id: payment.paymentId, amount_minor: 0, currency: "INR", status: "paid",
        raw: { promoCode: college.promo.code, discountMinor: FEE, declaredAdult: true, collegePromo: true }, paid_at: payment.paidAt, created_at: payment.paidAt, updated_at: payment.paidAt });
      add("promo_code_usages", { id: uuid(`usage:${k}`), promo_code_id: college.promo.id, user_id: s.id, order_id: payment.orderId, discount_applied_minor: FEE, created_at: payment.paidAt, single_use: false });
      add("college_consents", { id: consentId, user_id: s.id, college_id: college.id, notice_version: CONSENT.v, notice_hash: CONSENT.h, purposes: CONSENT.p, declared_adult: true, granted_at: payment.paidAt, withdrawn_at: null, user_agent: "seed" });
      add("college_memberships", { id: uuid(`membership:${k}`), user_id: s.id, college_id: college.id, status: "verified", verified_by: "college_code", year, branch: uni[2], consent_id: consentId, joined_at: payment.paidAt, left_at: null, decided_at: null, decided_by_type: null, decided_by_id: null });
      add("college_roster", { id: uuid(`roster:${k}`), college_id: college.id, email: s.email, name: `${s.first} ${s.last}`, roll_no: `R${2027 - year}${pad(k, 4)}`, year, branch: uni[2], created_at: iso(-60 * DAY), phone: null });
    } else {
      add("intern_payments", { id: uuid(`ipay:${k}`), intern_id: s.id, gateway: payment.gateway, order_id: payment.orderId, payment_id: payment.paymentId, amount_minor: FEE, currency: "INR", status: "paid",
        raw: payment.gateway === "manual" ? { method: "manual", markedBy: ADMIN, reference: `UTR${pad(k, 8)}` } : {}, paid_at: payment.paidAt, created_at: payment.paidAt, updated_at: payment.paidAt });
    }
  }

  // AI interview.
  if (s.step === "ai_waiting") aiInterview(s, "pending", { slot: 3 * DAY, created: -(2 + s.i) * DAY, selected: false });
  if (s.step === "ai_sent") aiInterview(s, "sent", { slot: 2 * DAY, link: true, created: -3 * DAY, updated: -(1 + s.i * 0.2) * DAY });
  if (s.step === "ai_scheduled") aiInterview(s, "scheduled", { slot: (2 + s.i) * DAY, link: true, created: -4 * DAY, updated: -1 * DAY });
  if (s.step === "ai_expired") void (s.i < 2 ? aiInterview(s, "missed", { slot: -(6 + s.i) * DAY, link: true, created: -12 * DAY, updated: -5 * DAY }) : aiInterview(s, "sent", { slot: -25 * DAY, link: true, created: -30 * DAY, updated: -28 * DAY }));
  if (s.score !== null) aiInterview(s, "completed", { slot: -(30 + (k % 10)) * DAY, link: true });

  // Presence: most students who got going were online lately.
  if (stepAt >= at("complete") && k % 4 !== 0) add("user_presence", { user_id: s.id, last_seen_at: iso(-((k * 13) % 72) * HOUR), show_activity: true });
  if (stepAt >= at("interviewed") && k % 5 === 0) for (let m = 0; m < 3; m++) add("presence_minutes", { user_id: s.id, minute: new Date(Math.floor((NOW - (k % 3 + 1) * DAY + m * MIN) / MIN) * MIN).toISOString() });
  if (college && k % 3 === 0) add("college_presence", { user_id: s.id, college_id: college.id, last_seen_at: iso(-((k * 7) % 96) * HOUR) });
}

/* ── offers, meetings, hires ────────────────────────────────────────── */
const S = (step, i) => students.find((s) => s.step === step && s.i === i);
for (const s of students) {
  const k = s.n;
  const stipend = 8000 + (k % 8) * 1000;
  if (s.step === "interviewed" && s.i >= 7 && s.i <= 9) {
    const emp = nextEmployer();
    const st = ["pending", "scheduled", "completed"][s.i - 7];
    employerMeeting(s, emp, emp.projects[0], st, st === "completed" ? -3 * DAY : st === "scheduled" ? 3 * DAY : 4 * DAY, "m");
  }
  if (s.step === "offer_sent") {
    if (s.i <= 1) { const emp = nextDriveEmployer(); proposal(s, { key: "ft", emp, project: ftProject(emp), drive: true, status: "sent", offer: ftOffer("Graduate Engineer", 600000 + s.i * 120000, 60 * DAY, { driveId: DRIVE.id, feeRate: 0.01 }), created: -9 * DAY }); }
    else if (s.i === 2) { const emp = nextDriveEmployer(); proposal(s, { key: "int", emp, project: emp.projects[0], drive: true, status: "sent", offer: internOffer("Data Intern", 25 * DAY, stipend), created: -9 * DAY }); }
    else {
      const emp = nextEmployer();
      const interviewId = s.i === 3 ? employerMeeting(s, emp, emp.projects[0], "completed", -6 * DAY, "o") : null;
      proposal(s, { key: "int", emp, project: emp.projects[0], status: "sent", interviewId, offer: internOffer(emp.projects[0].name, (22 + s.i) * DAY, stipend), created: -(2 + s.i) * DAY });
    }
    if (s.i === 5 || s.i === 6) { const emp = nextEmployer(); proposal(s, { key: "old", emp, project: emp.projects[0], status: s.i === 5 ? "rejected" : "expired",
      offer: internOffer(emp.projects[0].name, s.i === 5 ? 30 * DAY : -4 * DAY, stipend, s.i === 5 ? { declinedBy: "intern" } : { expiredReason: "no_reply_past_start", expiredAt: iso(-3 * DAY) }), created: -16 * DAY }); }
  }
  if (s.step === "accepted") {
    if (s.i === 0) { const emp = nextDriveEmployer(); proposal(s, { key: "ft", emp, project: ftProject(emp), drive: true, status: "accepted", offer: ftOffer("Associate Analyst", 720000, 70 * DAY, { driveId: DRIVE.id, feeRate: 0.01 }, { acceptedAt: iso(-2 * DAY), termsAcceptedAt: iso(-2 * DAY) }), created: -8 * DAY, updated: -2 * DAY }); }
    else { const emp = nextEmployer(); proposal(s, { key: "int", emp, project: emp.projects[0], status: "accepted", offer: internOffer(emp.projects[0].name, (24 + s.i) * DAY, stipend, { acceptedAt: iso(-1 * DAY), termsAcceptedAt: iso(-1 * DAY) }), created: -5 * DAY, updated: -1 * DAY }); }
  }
  if (s.step === "rejected") { const emp = nextEmployer(); proposal(s, { key: "int", emp, project: emp.projects[0], status: "rejected", offer: internOffer(emp.projects[0].name, 26 * DAY, stipend, { declinedBy: "intern" }), created: -(6 + s.i) * DAY, updated: -(4 + s.i) * DAY }); }
  if (s.step === "expired") { const emp = nextEmployer(); proposal(s, { key: "int", emp, project: emp.projects[0], status: "expired", offer: internOffer(emp.projects[0].name, -(3 + s.i) * DAY, stipend, { expiredReason: "no_reply_past_start", expiredAt: iso(-(2 + s.i) * DAY) }), created: -(14 + s.i) * DAY, updated: -(2 + s.i) * DAY }); }
  if (s.step === "withdrawn") { const emp = nextEmployer(); proposal(s, { key: "int", emp, project: emp.projects[0], status: "withdrawn", reason: ["Position filled internally", "Budget on hold", "Role changed"][s.i], offer: internOffer(emp.projects[0].name, 28 * DAY, stipend), created: -(7 + s.i) * DAY, updated: -(5 + s.i) * DAY }); }
  if (s.step === "hired_int" || s.step === "hired_both") {
    const drive = s.step === "hired_int" && s.i <= 1;
    const emp = drive ? nextDriveEmployer() : nextEmployer();
    const startOff = s.step === "hired_int" && s.i >= 9 ? (5 + s.i) * DAY : -(10 + ((k * 11) % 55)) * DAY;
    const interviewId = s.step === "hired_int" && (s.i === 3 || s.i === 4) ? employerMeeting(s, emp, emp.projects[0], "completed", startOff - 14 * DAY, "h") : null;
    // A hire starting soon was still sent, accepted and paid in the past: never date an event after today.
    const hiredOff = Math.min(startOff - 5 * DAY, -(1 + (s.i % 3)) * DAY);
    const acceptedOff = Math.min(startOff - 8 * DAY, hiredOff - 2 * DAY);
    const p = proposal(s, { key: "int", emp, project: emp.projects[0], drive, status: "hired", interviewId, offer: internOffer(emp.projects[0].name, startOff, stipend, { acceptedAt: iso(acceptedOff), termsAcceptedAt: iso(acceptedOff) }),
      created: Math.min(startOff - 12 * DAY, acceptedOff - 4 * DAY), updated: hiredOff, hiredAt: hiredOff });
    hirePayment(p);
    if (s.step === "hired_int" && s.i === 0) proposal(s, { key: "old", emp: nextEmployer(), project: offDrive[0].projects[0], status: "withdrawn", reason: "Hired someone else first", offer: internOffer("Ops Intern", 20 * DAY, stipend), created: startOff - 20 * DAY });
    s.hire = { p, emp, startOff };
    if (s.step === "hired_both" && s.i <= 1) {
      const ppo = proposal(s, { key: "ppo", emp, project: ftProject(emp), status: "hired", offer: ftOffer("Software Engineer", 840000 + s.i * 60000, 40 * DAY, { baseProposalId: p.id }, { acceptedAt: iso(-3 * DAY) }), created: -6 * DAY, updated: -2 * DAY, hiredAt: -2 * DAY });
      hirePayment(ppo);
    }
    if (s.step === "hired_both" && s.i === 2) {
      const de = nextDriveEmployer();
      const ft = proposal(s, { key: "ft", emp: de, project: ftProject(de), drive: true, status: "hired", offer: ftOffer("Graduate Analyst", 660000, 75 * DAY, { driveId: DRIVE.id, feeRate: 0.01 }, { acceptedAt: iso(-4 * DAY) }), created: -9 * DAY, updated: -3 * DAY, hiredAt: -3 * DAY });
      hirePayment(ft);
    }
  }
  if (s.step === "hired_ft") {
    const emp = nextDriveEmployer();
    const p = proposal(s, { key: "ft", emp, project: ftProject(emp), drive: true, status: "hired", offer: ftOffer("Graduate Engineer", 600000 + s.i * 90000, (50 + s.i * 5) * DAY, { driveId: DRIVE.id, feeRate: 0.01 }, { acceptedAt: iso(-(4 + s.i) * DAY) }),
      created: -9 * DAY, updated: -(3 + s.i) * DAY, hiredAt: -(3 + s.i) * DAY });
    hirePayment(p);
  }
}

// Timesheets and payouts for internships that started more than 35 days ago.
let payoutsLeft = 2;
for (const s of students) {
  if (!s.hire || s.hire.startOff > -35 * DAY) continue;
  const start = dateOnly(s.hire.startOff);
  const endD = new Date(Date.parse(start + "T00:00:00Z")); endD.setUTCMonth(endD.getUTCMonth() + 1); endD.setUTCDate(endD.getUTCDate() - 1);
  const end = endD.toISOString().slice(0, 10);
  const entries = [];
  for (let d = Date.parse(start + "T00:00:00Z"); d <= endD.getTime(); d += DAY) {
    const dow = new Date(d).getUTCDay(); const off = dow === 0 || dow === 6;
    entries.push({ date: new Date(d).toISOString().slice(0, 10), hours: off ? 0 : 8, note: "", status: off ? "Fixed off" : "Present" });
  }
  const after = endD.getTime() + DAY;
  add("timesheets", { id: uuid(`ts:${s.n}`), proposal_id: s.hire.p.id, employer_id: s.hire.emp.id, intern_id: s.id, period_start: start, period_end: end, status: "approved", entries,
    submitted_at: new Date(after).toISOString(), approved_at: new Date(after + DAY).toISOString(), created_at: new Date(after).toISOString(), updated_at: new Date(after + DAY).toISOString() });
  if (payoutsLeft-- > 0) {
    const stipend = s.hire.p.offer_details.internStipendMonthly;
    add("intern_payouts", { id: uuid(`payout:${s.n}`), intern_id: s.id, amount_minor: stipend * 100, currency: "INR", status: "paid", method: "bank", reference_id: `UTR${TAG}${pad(s.n)}`, notes: "Stipend, first month",
      raw: {}, paid_at: new Date(after + 3 * DAY).toISOString(), created_at: new Date(after + 2 * DAY).toISOString(), updated_at: new Date(after + 3 * DAY).toISOString(), kind: "stipend", bonus_proposal_id: null });
  }
}

// Drive shortlist and meetings for the drive college's students.
const driveStudents = students.filter((s) => s.isDriveCollege);
driveStudents.forEach((s, j) => {
  const emp = onDrive[j % onDrive.length];
  add("college_drive_shortlist", { id: uuid(`sl:${s.n}`), drive_id: DRIVE.id, employer_id: emp.id, user_id: s.id, created_at: iso(Date.parse(DRIVE.start + "Z") - NOW + (j + 2) * HOUR) });
  if (j < 6) {
    const st = ["accepted", "accepted", "declined", "requested", "expired", "cancelled"][j];
    const startsAt = Date.parse(DRIVE.start + "Z") + (1 + j * 0.5) * DAY;
    add("college_drive_meetings", { id: uuid(`dm:${s.n}`), drive_id: DRIVE.id, employer_id: emp.id, user_id: s.id, starts_at: new Date(startsAt).toISOString(), status: st,
      meeting_link: st === "accepted" ? "https://meet.example.com/findtern-drive" : null, calendar_event_id: null, responded_at: ["accepted", "declined"].includes(st) ? new Date(startsAt - 20 * HOUR).toISOString() : null,
      created_at: new Date(startsAt - DAY).toISOString() });
  }
});

// Admin follow-up calls and nudges on early students.
const fu = (s, status, off, note) => add("admin_follow_ups", { id: uuid(`fu:${s.n}:${status}:${off}`), target_type: "student", target_id: s.id, status, note, admin_id: ADMIN, created_at: iso(off), called_at: iso(off) });
fu(S("partial", 0), "call_1", -6 * DAY, "Reached, will finish the profile this week");
fu(S("partial", 0), "call_2", -2 * DAY, "Second call, said done by Friday");
fu(S("partial", 1), "call_1", -4 * DAY, "No answer, left a message");
fu(S("complete", 0), "call_1", -3 * DAY, "Explained the AI interview");
fu(S("complete", 1), "call_1", -5 * DAY, "Asked about the fee");
fu(S("complete", 1), "call_2", -1 * DAY, "Will apply after exams");
fu(S("ai_unpaid", 0), "call_1", -1 * DAY, "Payment link resent");
const nudge = (s, title, off) => add("notifications", { id: uuid(`nudge:${s.n}:${off}`), recipient_type: "intern", recipient_id: s.id, type: "nudge", title, message: "A quick reminder from the Findtern team.", data: {}, dedupe_key: null, is_read: false, read_at: null, created_at: iso(off) });
nudge(S("partial", 0), "Finish your profile", -5 * DAY);
nudge(S("partial", 2), "Finish your profile", -3 * DAY);
nudge(S("complete", 2), "Apply for the AI interview", -2 * DAY);
nudge(S("ai_unpaid", 1), "Complete your payment", -1 * DAY);
nudge(S("ai_sent", 0), "Your AI interview link is waiting", -12 * HOUR);
const collegeNudges = students.filter((s) => s.collegeId && at(s.step) >= at("interviewed")).slice(0, 5).map((s, j) => ({ id: uuid(`cn:${s.n}`), college_id: s.collegeId, user_id: s.id, kind: ["online", "offer", "interview", "open_to_work", "online"][j], created_at: iso(-(j + 1) * DAY) }));

/* ── self-check before writing anything ─────────────────────────────── */
const problems = [];
for (const p of proposals) for (const k of ["created_at", "hired_at"]) if (p[k] && Date.parse(p[k]) > NOW) problems.push(`offer ${p.id} ${k} is in the future`);
for (const r of T.employer_payments ?? []) if (Date.parse(r.paid_at) > NOW) problems.push(`payment ${r.id} paid_at is in the future`);
// An internship hire's payment is what the app prices that hire at (dues.ts: acceptedLineCharge upfront, fee 0 here).
for (const p of proposals) {
  if (p.offer_details.fullTimeOffer || !p.hired_at) continue;
  const pay = (T.employer_payments ?? []).find((r) => r.raw.notes.proposalIds.includes(p.id));
  const app = acceptedLineCharge(parseOffer(p.offer_details, "INR"), "upfront", { feeMinor: 0 }).totalMinor;
  if (!pay || pay.amount_minor !== app) problems.push(`offer ${p.id}: payment ${pay?.amount_minor} but the app prices it at ${app}`);
}
for (const s of students) {
  const expectComplete = at(s.step) >= at("complete");
  if (s.step === "signup") continue;
  const row = T.intern_onboarding.find((r) => r.user_id === s.id);
  const ok = isProfileSubmittedComplete({ ...row, aadhaarNumber: row.aadhaar_number, panNumber: row.pan_number, pinCode: row.pin_code, extraData: row.extra_data, experienceJson: row.experience_json, locationTypes: row.location_types, preferredLocations: row.preferred_locations, hasLaptop: row.has_laptop, linkedinUrl: row.linkedin_url, previewSummary: row.preview_summary }, s._docs);
  if (ok !== expectComplete) problems.push(`#${s.n} ${s.step}: profile complete=${ok}, expected ${expectComplete}`);
}
const names = new Set(students.map((s) => `${s.first} ${s.last}`));
if (names.size !== 100) problems.push(`names not unique: ${names.size}`);
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }

/* ── SQL ────────────────────────────────────────────────────────────── */
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;
/*
 * Compact form, so the file fits a single SQL call: our ids become "~{key}" (rebuilt by pg_temp.u), a column with one
 * value is sent once, a JSON object column is sent as one template plus a per-row patch ("~DEL" removes a key), and
 * rows are positional arrays. pg_temp.x expands a table spec back into the exact rows built above.
 */
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}/g;
const tok = (v) => {
  if (typeof v === "string") return v.replace(UUID_RE, (m) => (KEY_OF.has(m) ? `~{${KEY_OF.get(m)}}` : m));
  if (Array.isArray(v)) return v.map(tok);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [tok(k), tok(x)]));
  return v;
};
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const canon = (v) => (Array.isArray(v) ? v.map(canon) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const patch = (tpl, v) => {
  if (!isObj(tpl) || !isObj(v)) return v;
  const out = {};
  for (const k of Object.keys(tpl)) if (!(k in v)) out[k] = "~DEL";
  for (const [k, x] of Object.entries(v)) if (!(k in tpl) || !same(tpl[k], x)) out[k] = isObj(tpl[k]) && isObj(x) ? patch(tpl[k], x) : x;
  return out;
};
const merge = (a, b) => {
  if (!isObj(a) || !isObj(b)) return b;
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (b[k] === "~DEL") continue; out[k] = k in b ? merge(a[k], b[k]) : a[k]; }
  return out;
};
const spec = (table, rows) => {
  rows = rows.map(tok);
  const cols = Object.keys(rows[0]);
  for (const r of rows) if (Object.keys(r).join() !== cols.join()) throw new Error(`${table}: rows with different columns`);
  const k = {}, t = {}, c = [];
  for (const col of cols) {
    if (rows.every((r) => same(r[col], rows[0][col]))) { k[col] = rows[0][col]; continue; }
    c.push(col);
    if (rows.filter((r) => isObj(r[col])).length * 2 >= rows.length) {
      let best = null, bestSize = Infinity;
      for (const cand of new Set(rows.filter((r) => isObj(r[col])).map((r) => JSON.stringify(r[col])))) {
        const tpl = JSON.parse(cand);
        const size = rows.reduce((n, r) => n + JSON.stringify(patch(tpl, r[col])).length, 0);
        if (size < bestSize) { best = tpl; bestSize = size; }
      }
      t[col] = best;
    }
  }
  const r = rows.map((row) => c.map((col) => (col in t ? patch(t[col], row[col]) : row[col])));
  // Prove the round trip before trusting it.
  r.forEach((arr, i) => { const back = { ...k }; c.forEach((col, j) => { back[col] = col in t ? merge(t[col], arr[j]) : arr[j]; }); for (const col of cols) if (!same(back[col], rows[i][col])) throw new Error(`${table} row ${i} col ${col}: compact form does not round-trip`); });
  return { cols, json: JSON.stringify({ k, t, c, r }) };
};
const insert = (table) => {
  const rows = T[table] ?? [];
  if (!rows.length) return "";
  const { cols, json } = spec(table, rows);
  return `INSERT INTO ${table} (${cols.join(", ")})\n  SELECT ${cols.join(", ")} FROM jsonb_populate_recordset(NULL::${table}, pg_temp.x(${q(json)}::jsonb));\n`;
};
const helpers = `
CREATE FUNCTION pg_temp.u(k text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT substr(h, 1, 8) || '-' || substr(h, 9, 4) || '-5' || substr(h, 14, 3) || '-a' || substr(h, 18, 3) || '-' || substr(h, 21, 12) FROM (SELECT md5('${TAG}:' || k) AS h) x $f$;
CREATE FUNCTION pg_temp.s(v text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE m text;
BEGIN
  LOOP
    m := substring(v from '~\\{([^}]*)\\}');
    EXIT WHEN m IS NULL;
    v := replace(v, '~{' || m || '}', pg_temp.u(m));
  END LOOP;
  RETURN v;
END $f$;
CREATE FUNCTION pg_temp.r(j jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE o jsonb;
BEGIN
  IF jsonb_typeof(j) = 'string' THEN RETURN to_jsonb(pg_temp.s(j #>> '{}')); END IF;
  IF jsonb_typeof(j) = 'object' THEN SELECT coalesce(jsonb_object_agg(pg_temp.s(key), pg_temp.r(value)), '{}'::jsonb) INTO o FROM jsonb_each(j); RETURN o; END IF;
  IF jsonb_typeof(j) = 'array' THEN SELECT coalesce(jsonb_agg(pg_temp.r(value) ORDER BY n), '[]'::jsonb) INTO o FROM jsonb_array_elements(j) WITH ORDINALITY e(value, n); RETURN o; END IF;
  RETURN j;
END $f$;
CREATE FUNCTION pg_temp.m(a jsonb, b jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE o jsonb;
BEGIN
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' OR jsonb_typeof(b) IS DISTINCT FROM 'object' THEN RETURN b; END IF;
  SELECT coalesce(jsonb_object_agg(k, CASE WHEN b ? k THEN pg_temp.m(a -> k, b -> k) ELSE a -> k END), '{}'::jsonb) INTO o
    FROM (SELECT jsonb_object_keys(a) AS k UNION SELECT jsonb_object_keys(b)) ks WHERE (b -> k) IS DISTINCT FROM '"~DEL"'::jsonb;
  RETURN o;
END $f$;
CREATE FUNCTION pg_temp.x(sp jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE out jsonb := '[]'::jsonb; rw jsonb; o jsonb;
BEGIN
  FOR rw IN SELECT value FROM jsonb_array_elements(sp -> 'r') LOOP
    SELECT coalesce(jsonb_object_agg(c.value #>> '{}', CASE WHEN (sp -> 't') ? (c.value #>> '{}') THEN pg_temp.m(sp -> 't' -> (c.value #>> '{}'), rw -> (c.n::int - 1)) ELSE rw -> (c.n::int - 1) END), '{}'::jsonb)
      INTO o FROM jsonb_array_elements(sp -> 'c') WITH ORDINALITY c(value, n);
    out := out || jsonb_build_array(pg_temp.r(coalesce(sp -> 'k', '{}'::jsonb) || o));
  END LOOP;
  RETURN out;
END $f$;
`;

const wipe = `
-- 1. Who goes: every student.
CREATE TEMP TABLE gone_u ON COMMIT DROP AS SELECT id, lower(email) AS email FROM users WHERE role = 'intern';
CREATE TEMP TABLE gone_p ON COMMIT DROP AS SELECT id FROM proposals WHERE intern_id IN (SELECT id FROM gone_u);
CREATE TEMP TABLE gone_i ON COMMIT DROP AS SELECT id FROM interviews WHERE intern_id IN (SELECT id FROM gone_u);
CREATE TEMP TABLE gone_t ON COMMIT DROP AS SELECT id FROM threads WHERE intern_id IN (SELECT id FROM gone_u) OR proposal_id IN (SELECT id FROM gone_p);
-- Promo codes: give back the uses being removed.
UPDATE promo_codes pc SET used_count = GREATEST(0, coalesce(pc.used_count, 0) - x.n), updated_at = now()
  FROM (SELECT promo_code_id, count(*)::int AS n FROM promo_code_usages WHERE user_id IN (SELECT id FROM gone_u) GROUP BY promo_code_id) x WHERE pc.id = x.promo_code_id;
-- Hire payments of the offers being removed (the link table since 0061, plus the notes for older rows).
DELETE FROM employer_payments WHERE id IN (SELECT payment_id FROM employer_payment_proposals WHERE proposal_id IN (SELECT id FROM gone_p));
DELETE FROM employer_payment_proposals WHERE proposal_id IN (SELECT id FROM gone_p);
DELETE FROM employer_payments WHERE (raw->'notes'->'proposalIds') ?| ARRAY(SELECT id::text FROM gone_p) OR raw->>'proposalId' IN (SELECT id FROM gone_p);
DELETE FROM messages WHERE thread_id IN (SELECT id FROM gone_t);
DELETE FROM threads WHERE id IN (SELECT id FROM gone_t);
DELETE FROM meeting_gate_acceptances WHERE interview_id IN (SELECT id FROM gone_i) OR user_id IN (SELECT id FROM gone_u);
DELETE FROM meeting_transcripts WHERE interview_id IN (SELECT id FROM gone_i);
DELETE FROM proposal_withdrawals WHERE proposal_id IN (SELECT id FROM gone_p);
DELETE FROM timesheets WHERE proposal_id IN (SELECT id FROM gone_p) OR intern_id IN (SELECT id FROM gone_u);
DELETE FROM college_wallet_entries WHERE proposal_id IN (SELECT id FROM gone_p) OR intern_id IN (SELECT id FROM gone_u);
DELETE FROM intern_payouts WHERE intern_id IN (SELECT id FROM gone_u) OR bonus_proposal_id IN (SELECT id FROM gone_p);
DELETE FROM proposals WHERE id IN (SELECT id FROM gone_p);
DELETE FROM interviews WHERE id IN (SELECT id FROM gone_i);
DELETE FROM intern_payments WHERE intern_id IN (SELECT id FROM gone_u);
DELETE FROM intern_document WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM intern_onboarding WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM employer_cart_items WHERE intern_id IN (SELECT id FROM gone_u);
DELETE FROM profile_views WHERE intern_id IN (SELECT id FROM gone_u);
DELETE FROM intern_saved_projects WHERE intern_id IN (SELECT id FROM gone_u);
DELETE FROM identity_reviews WHERE candidate_intern_id IN (SELECT id FROM gone_u);
DELETE FROM drive_entitlements WHERE intern_id IN (SELECT id FROM gone_u);
UPDATE drive_roster_entries SET intern_id = NULL WHERE intern_id IN (SELECT id FROM gone_u);
DELETE FROM college_memberships WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_consents WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_denials WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_leave_requests WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_drive_meetings WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_drive_shortlist WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_nudges WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_presence WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM college_audit_log WHERE subject_user_id IN (SELECT id FROM gone_u);
DELETE FROM college_roster WHERE lower(email) IN (SELECT email FROM gone_u);
UPDATE college_drives SET include_user_ids = (SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM jsonb_array_elements_text(include_user_ids) v WHERE v NOT IN (SELECT id FROM gone_u))
  WHERE jsonb_typeof(include_user_ids) = 'array' AND jsonb_array_length(include_user_ids) > 0;
UPDATE college_drives SET exclude_user_ids = (SELECT coalesce(jsonb_agg(v), '[]'::jsonb) FROM jsonb_array_elements_text(exclude_user_ids) v WHERE v NOT IN (SELECT id FROM gone_u))
  WHERE jsonb_typeof(exclude_user_ids) = 'array' AND jsonb_array_length(exclude_user_ids) > 0;
DELETE FROM notifications WHERE recipient_id IN (SELECT id FROM gone_u);
DELETE FROM notification_prefs WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM push_subscriptions WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM realtime_events WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM user_presence WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM presence_minutes WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM account_strikes WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM promo_code_usages WHERE user_id IN (SELECT id FROM gone_u);
DELETE FROM email_otps WHERE subject_id IN (SELECT id FROM gone_u);
DELETE FROM password_reset_tokens WHERE subject_id IN (SELECT id FROM gone_u);
DELETE FROM admin_follow_ups WHERE target_type = 'student' AND target_id IN (SELECT id FROM gone_u);
DELETE FROM users WHERE id IN (SELECT id FROM gone_u);
`;

const TABLES = ["users", "intern_onboarding", "intern_document", "intern_payments", "promo_code_usages", "college_consents", "college_memberships", "college_roster", "interviews", "proposals",
  "proposal_withdrawals", "employer_payments", "timesheets", "intern_payouts", "college_drive_shortlist", "college_drive_meetings", "admin_follow_ups", "notifications", "user_presence",
  "presence_minutes", "college_presence"];

const usageByCode = {};
for (const u of T.promo_code_usages ?? []) usageByCode[u.promo_code_id] = (usageByCode[u.promo_code_id] ?? 0) + 1;

const check = `(SELECT json_build_object(
  'interns', (SELECT count(*) FROM users WHERE role = 'intern'),
  'seeded', (SELECT count(*) FROM users WHERE email LIKE '%@${DOMAIN}'),
  'orphan_onboarding', (SELECT count(*) FROM intern_onboarding o WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = o.user_id)),
  'orphan_proposals', (SELECT count(*) FROM proposals p WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.intern_id) OR NOT EXISTS (SELECT 1 FROM employers e WHERE e.id = p.employer_id) OR NOT EXISTS (SELECT 1 FROM projects j WHERE j.id = p.project_id)),
  'orphan_interviews', (SELECT count(*) FROM interviews i WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = i.intern_id)),
  'orphan_hire_payments', (SELECT count(*) FROM employer_payments ep WHERE ep.raw->'notes'->'proposalIds' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM proposals p WHERE (ep.raw->'notes'->'proposalIds') ? p.id)),
  'proposals', (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM proposals GROUP BY status) x),
  'hired_students', (SELECT count(DISTINCT intern_id) FROM proposals WHERE status IN ('hired', 'completed') OR hired_at IS NOT NULL),
  'ai', (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM interviews WHERE employer_id = 'admin' GROUP BY status) x),
  'meetings', (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM interviews WHERE employer_id <> 'admin' GROUP BY status) x),
  'memberships', (SELECT count(*) FROM college_memberships),
  'promo_used', (SELECT json_object_agg(code, used_count) FROM promo_codes WHERE id IN (${Object.keys(usageByCode).map(q).join(", ") || "''"}))
))`;

const sql = `-- Generated by e2e/seed-staging-students.mjs at ${new Date(NOW).toISOString()} (${DRY ? "DRY RUN: rolls back" : "WRITE"}).
BEGIN;
${helpers}
${wipe}
-- 2. The 100 students.
${TABLES.map(insert).join("")}
INSERT INTO college_nudges (id, college_id, admin_id, user_id, kind, created_at)
  SELECT x.id, x.college_id, (SELECT min(ca.id) FROM college_admins ca WHERE ca.college_id = x.college_id), x.user_id, x.kind, x.created_at
  FROM jsonb_populate_recordset(NULL::college_nudges, pg_temp.x(${q(spec("college_nudges", collegeNudges).json)}::jsonb)) x
  WHERE EXISTS (SELECT 1 FROM college_admins ca WHERE ca.college_id = x.college_id);
-- Payment -> offer links for the hire payments above (what the order route writes since 0061).
INSERT INTO employer_payment_proposals (payment_id, proposal_id)
  SELECT ep.id, ids.pid FROM employer_payments ep, LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(ep.raw->'notes'->'proposalIds') = 'array' THEN ep.raw->'notes'->'proposalIds' ELSE '[]'::jsonb END) ids(pid)
  WHERE ep.id IN (${(T.employer_payments ?? []).map((r) => q(r.id)).join(", ") || "''"}) AND EXISTS (SELECT 1 FROM proposals p WHERE p.id = ids.pid)
  ON CONFLICT DO NOTHING;
${Object.entries(usageByCode).map(([id, n]) => `UPDATE promo_codes SET used_count = coalesce(used_count, 0) + ${n}, updated_at = now() WHERE id = ${q(id)};`).join("\n")}
-- 3. Self-check. Foreign keys are deferred to COMMIT; check them now so a dry run tests them too.
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
DECLARE v_n int; v_o int;
BEGIN
  SELECT count(*) INTO v_n FROM users WHERE role = 'intern';
  IF v_n <> 100 THEN RAISE EXCEPTION 'expected 100 students, found %', v_n; END IF;
  SELECT count(*) INTO v_o FROM proposals p WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = p.intern_id) OR NOT EXISTS (SELECT 1 FROM projects j WHERE j.id = p.project_id);
  IF v_o <> 0 THEN RAISE EXCEPTION 'proposals pointing at nothing: %', v_o; END IF;
  ${DRY ? `RAISE EXCEPTION 'DRY RUN OK, rolled back: %', ${check};` : ""}
END $$;
COMMIT;
SELECT ${check} AS result;
`;

writeFileSync(OUT, sql);
writeFileSync(CREDS, JSON.stringify({ site: "https://findtern.vercel.app/login", password, students: logins }, null, 2), { mode: 0o600 });
chmodSync(CREDS, 0o600);
const counts = Object.fromEntries(Object.entries(T).map(([t, r]) => [t, r.length]));
console.log(JSON.stringify({ bytes: sql.length, steps: Object.fromEntries(STEPS.map(([s, n]) => [s, n])), rows: { ...counts, college_nudges: collegeNudges.length } }));
