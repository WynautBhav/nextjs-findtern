#!/usr/bin/env node
/**
 * Add-on to simulate.mjs (run after it, same database, same QA server and clock): payroll and refunds over the
 * last ~80 days, through the app's own routes.
 *
 *  Payroll: a US company (USD) applies for International FTE, admin approves it, it hires two students on USD
 *  internships and converts them to USD full-time roles (offer letter uploaded as a PDF); each month admin issues the
 *  payroll invoice, records the wire when it lands, and pays the salary out in INR ("payroll" payouts).
 *  Refunds: admin records part and full refunds on company orders (each with its GST credit note), and refunds some
 *  timesheet-surplus credits to the company.
 *
 *   DATABASE_URL=… BASE=http://localhost:3797 SIM_CLOCK_FILE=… CRON_SECRET=… node e2e/platform/addon-payroll-refunds.mjs
 * LOCAL ONLY. Password for the new company login: Findtern@2026.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { hash } from "@node-rs/argon2";
import pg from "pg";

const DB_URL = process.env.DATABASE_URL, BASE = process.env.BASE ?? "http://localhost:3797", CLOCK = process.env.SIM_CLOCK_FILE, CRON = process.env.CRON_SECRET;
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(DB_URL ?? "")) throw new Error("loopback DATABASE_URL only");
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE) || !CLOCK || !CRON) throw new Error("local BASE, SIM_CLOCK_FILE and CRON_SECRET required");
const PASSWORD = "Findtern@2026", TERMS_VERSION = "2026-11-06";
const DAY = 86_400_000, HOUR = 3_600_000, MIN = 60_000;
const ERRLOG = ".sim/addon-errors.log";
writeFileSync(ERRLOG, "");
const db = new pg.Client({ connectionString: DB_URL, options: "-c TimeZone=UTC" });
await db.connect();
pg.types.setTypeParser(1114, (v) => new Date(`${v.replace(" ", "T")}Z`));
const q = async (s, p = []) => (await db.query(s, p)).rows;
const one = async (s, p = []) => (await q(s, p))[0];
const REAL_START = Date.now();
let SIM = 0;
const simIso = (ms = SIM) => new Date(ms).toISOString();
const istDate = (ms = SIM) => new Date(ms + 330 * MIN).toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const NOW_COLS = (await q(`SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = 'public' AND column_default ILIKE '%now()%' AND data_type LIKE 'timestamp%'`)).map((r) => [r.t, r.c]);
const stamp = () => db.query(NOW_COLS.map(([t, c]) => `UPDATE "${t}" SET "${c}" = '${simIso()}' WHERE "${c}" >= '${new Date(REAL_START - MIN).toISOString()}'`).join(";\n"));
async function setSim(ms) { SIM = ms; const off = ms - Date.now(); writeFileSync(CLOCK, String(off)); await q(`UPDATE simclock.cfg SET offset_ms = $1`, [off]); await new Promise((r) => setTimeout(r, 130)); }
const weekday = (iso) => { let d = iso; while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, 1); return d; };
const at = (daysAgo, hour = 11) => new Date(`${istDate(Date.now() - daysAgo * DAY)}T00:00:00+05:30`).getTime() + hour * HOUR;
const errors = {};
function client(label, relogin) {
  const jar = new Map();
  const self = {
    async call(method, url, body, opts = {}) {
      const headers = { origin: BASE, "x-forwarded-for": `10.9.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
      const csrf = jar.get("ft_csrf"); if (csrf) headers["x-csrf-token"] = decodeURIComponent(csrf);
      Object.assign(headers, opts.headers ?? {});
      if (body !== undefined && !opts.raw) headers["content-type"] = "application/json";
      const res = await fetch(`${BASE}${url}`, { method, headers, body: body === undefined ? undefined : opts.raw ? body : JSON.stringify(body), redirect: "manual" });
      for (const c of res.headers.getSetCookie?.() ?? []) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
      if (res.status === 401 && relogin && !self.retrying && !opts.login) { self.retrying = true; jar.clear(); try { await relogin(self); } finally { self.retrying = false; } return self.call(method, url, body, opts); }
      const text = await res.text(); let json = {}; try { json = JSON.parse(text); } catch { json = { text: text.slice(0, 200) }; }
      if (!res.ok) { const k = `${method} ${url.replace(/[0-9a-f-]{36}/g, ":id")} ${res.status}`; errors[k] = (errors[k] ?? 0) + 1; appendFileSync(ERRLOG, `${istDate()} ${label} ${k} ${JSON.stringify(json).slice(0, 300)}\n`); }
      return { ok: res.ok, status: res.status, body: json };
    },
  };
  return self;
}
const LOGIN = { intern: "/api/auth/login", employer: "/api/auth/employer/login", admin: "/api/auth/admin/login" };
const sessions = new Map();
async function as(kind, email) {
  if (sessions.has(email)) return sessions.get(email);
  const login = async (cl) => { const r = await cl.call("POST", LOGIN[kind], { email, password: PASSWORD }, { login: true }); if (!r.ok) throw new Error(`login ${email} ${r.status}`); };
  const c = client(`${kind}:${email}`, login); await login(c); sessions.set(email, c); return c;
}
const admin = () => as("admin", "ops@seed.findtern.test");
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

/* ── Payroll ── */
const E = { email: "people@harborpine.test", company: "Harbor & Pine Inc.", contact: "Dana Whitfield", city: "Austin", state: "Texas" };
await setSim(at(80, 10));
let emp = await one(`SELECT id FROM employers WHERE company_email = $1`, [E.email]);
const fresh = !emp;
if (fresh) emp = await one(`INSERT INTO employers (name, company_name, company_email, email_verified, country_code, phone_number, password, agreed_to_terms,
    website_url, company_size, country, city, state, billing_pincode, primary_contact_name, primary_contact_role,
    setup_completed, onboarding_completed, is_active, terms_accepted_version, terms_accepted_at, created_at)
  VALUES ($1,$2,$3,true,'+1','5125550147',$4,true,'https://harborpine.example.com','51-200','United States',$5,$6,'73301',$1,'Head of Talent',true,true,true,$7,$8,$9) RETURNING id`,
  [E.contact, E.company, E.email, await hash(PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 }), E.city, E.state, TERMS_VERSION, simIso(), simIso()]);
const ec = await as("employer", E.email);
let projectId = (await one(`SELECT id FROM projects WHERE employer_id = $1`, [emp.id]))?.id;
if (fresh) {
  const pr = must(await ec.call("POST", `/api/employer/${emp.id}/projects`, { projectName: "Data Platform Engineering", skills: ["Python", "SQL", "PostgreSQL", "Docker"], scopeOfWork: "long-term", fullTimeOffer: true, locationType: "remote", preferredLocations: [], city: E.city, state: E.state, timezone: "America/Chicago" }), "project");
  projectId = pr.project?.id ?? pr.id ?? (await one(`SELECT id FROM projects WHERE employer_id = $1`, [emp.id])).id;
  await ec.call("POST", `/api/employer/projects/${projectId}/transition`, { to: "published" });
  must(await ec.call("POST", `/api/employer/${emp.id}/international-fte`, {}), "apply FTE");
  await stamp();
  await setSim(at(79, 15));
  must(await (await admin()).call("PATCH", `/api/admin/companies/${emp.id}`, { internationalFteStatus: "approved" }), "approve FTE");
  await stamp();
}

// Two students in the pool, not hired, open to remote, score 6+ (the app decides visibility; refusals are skipped).
const cands = await q(`SELECT u.id, u.email FROM users u JOIN intern_onboarding o ON o.user_id = u.id
  WHERE o.extra_data->>'approvalStatus' = 'Approved' AND (o.extra_data->>'findternScore')::float >= 6.5 AND o.location_types ? 'remote'
    AND NOT EXISTS (SELECT 1 FROM proposals p WHERE p.intern_id = u.id AND p.status IN ('hired','accepted','sent','processing'))
  ORDER BY (o.extra_data->>'findternScore')::float DESC LIMIT 8`);
const hires = [];
for (const h of await q(`SELECT p.id pid, u.id, u.email FROM proposals p JOIN users u ON u.id = p.intern_id WHERE p.employer_id = $1 AND p.status = 'hired' AND NOT (p.offer_details ? 'fullTimeOffer')`, [emp.id])) {
  hires.push({ s: { id: h.id, email: h.email }, pid: h.pid, ic: await as("intern", h.email) });
}
for (const s of fresh ? cands : []) {
  if (hires.length === 2) break;
  await setSim(at(78, 11 + hires.length));
  const start = addDays(istDate(), 7);
  const r = await ec.call("POST", `/api/employer/${emp.id}/proposals`, { internId: s.id, projectId, flowType: "direct", agreedToPolicy: true, roleTitle: "Data Engineering Intern",
    jd: "Build data pipelines with the platform team.", additionalInfo: "Weekly demos with the platform lead.", mode: "remote", startDate: start, duration: "1m",
    shiftFrom: "10:00", shiftTo: "18:00", timezone: "Asia/Kolkata", laptop: "candidate", monthlyAmount: 600, currency: "USD" });
  if (!r.ok) continue;
  const pid = r.body?.proposal?.id ?? r.body?.id ?? (await one(`SELECT id FROM proposals WHERE intern_id = $1 AND employer_id = $2 ORDER BY created_at DESC LIMIT 1`, [s.id, emp.id])).id;
  await stamp();
  await setSim(at(77, 12 + hires.length));
  const ic = await as("intern", s.email);
  if (!(await ic.call("PATCH", `/api/proposals/${pid}/status`, { status: "accepted", agreedToTerms: true })).ok) continue;
  await stamp();
  await setSim(at(76, 12 + hires.length));
  const pay = await ec.call("POST", `/api/employer/${emp.id}/payment/razorpay/order`, { currency: "USD", proposalIds: [pid], mode: "upfront", paymentIndex: 0, testPay: true });
  await stamp();
  if (pay.ok) hires.push({ s, pid, ic });
}
console.log(`[addon] USD internship hires: ${hires.length}`);

// Converted to USD full-time roles through Findtern payroll, with the offer letter uploaded as a PDF.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const fte = [];
for (const [i, h] of hires.entries()) {
  await setSim(at(70, 11 + i));
  let ft = (await one(`SELECT id FROM proposals WHERE intern_id = $1 AND employer_id = $2 AND offer_details ? 'fullTimeOffer'`, [h.s.id, emp.id]))?.id;
  const annualCtc = [48000, 54000][i];
  if (!ft) {
  const up = must(await ec.call("POST", "/api/uploads", PDF, { raw: true, headers: { "content-type": "application/pdf", "x-document-kind": "offer_letter", "x-file-name": encodeURIComponent(`Offer letter ${i + 1}.pdf`) } }), "upload offer letter");
  const key = up.key ?? up.upload?.key;
  const r = await ec.call("POST", `/api/employer/${emp.id}/full-time-offer`, { proposalId: h.pid, jobTitle: "Data Engineer", jobMode: "remote", jobLocationCity: "Austin", jobLocationState: "Texas",
    timezone: "America/Chicago", shiftFrom: "09:00", shiftTo: "17:00", annualCtc, ctcCurrency: "USD", startDate: weekday(addDays(istDate(), 10)), offerLetterKey: key });
  await stamp();
  if (!r.ok) continue;
  ft = r.body?.proposal?.id ?? r.body?.id ?? (await one(`SELECT id FROM proposals WHERE intern_id = $1 AND employer_id = $2 ORDER BY created_at DESC LIMIT 1`, [h.s.id, emp.id])).id;
  }
  const st = (await one(`SELECT status FROM proposals WHERE id = $1`, [ft]))?.status;
  if (st === "hired") { fte.push({ ...h, ft, annualCtc, start: weekday(addDays(istDate(at(70)), 10)) }); continue; }
  await setSim(at(68, 13 + i));
  if (st === "sent" && !(await h.ic.call("PATCH", `/api/proposals/${ft}/status`, { status: "accepted", agreedToTerms: true, agreedToFullTimeTerms: true })).ok) continue;
  await stamp();
  await setSim(at(67, 14 + i));
  const pay = await ec.call("POST", `/api/employer/${emp.id}/payment/razorpay/order`, { currency: "USD", proposalIds: [ft], mode: "upfront", paymentIndex: 0, testPay: true });
  if (!pay.ok) await ec.call("POST", `/api/employer/${emp.id}/payment/razorpay/order`, { currency: "USD", proposalIds: [ft], mode: "postpaid", paymentIndex: 0, testPay: true });
  await stamp();
  fte.push({ ...h, ft, annualCtc, start: weekday(addDays(istDate(at(70)), 10)) });
}
console.log(`[addon] USD full-time payroll hires: ${fte.length}`);

// Each month: the payroll invoice (salary + $50 payroll fee), the wire a few days later, the salary paid out in INR.
const USD_INR = 84;
const monthStart = (iso, k) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + k, 1)); t.setUTCDate(Math.min(d, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate())); return t.toISOString().slice(0, 10); };
const isoOf = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
for (const f of fte) {
  const startRow = await one(`SELECT offer_details->'fullTimeOffer'->>'startDate' s FROM proposals WHERE id = $1`, [f.ft]);
  const startIso = startRow?.s ?? f.start;
  for (let k = 0; k < 6; k++) {
    const ms = monthStart(startIso, k);
    if (ms > istDate(Date.now())) break;
    // The hire logs the month: a sheet for it, every working day filled at the month's end, sent; the company approves.
    await setSim(new Date(`${ms}T10:00:00+05:30`).getTime() + 2 * HOUR);
    let sheet = await one(`SELECT id, period_start, period_end, status FROM timesheets WHERE proposal_id = $1 AND period_start = $2`, [f.ft, ms]);
    if (!sheet) {
      await f.ic.call("POST", "/api/intern/timesheets", { proposalId: f.ft, month: ms.slice(0, 7) });
      await stamp();
      sheet = await one(`SELECT id, period_start, period_end, status FROM timesheets WHERE proposal_id = $1 ORDER BY period_start DESC LIMIT 1`, [f.ft]);
    }
    if (!sheet) continue;
    const ps = isoOf(sheet.period_start), pe = isoOf(sheet.period_end);
    if (pe >= istDate(Date.now())) break; // the month in progress: nothing to invoice yet
    if (sheet.status === "draft" || sheet.status === "rejected") {
      await setSim(new Date(`${pe}T18:00:00+05:30`).getTime());
      const entries = [];
      for (let d = ps; d <= pe; d = addDays(d, 1)) { const off = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()); entries.push({ date: d, hours: off ? 0 : 8, note: "", status: off ? "Fixed off" : "Present" }); }
      await f.ic.call("PATCH", `/api/intern/timesheets/${sheet.id}`, { entries });
      await f.ic.call("POST", `/api/intern/timesheets/${sheet.id}/submit`, {});
      await stamp();
      await setSim(new Date(`${addDays(pe, 1)}T12:00:00+05:30`).getTime());
      await ec.call("PATCH", `/api/timesheets/${sheet.id}/decision`, { decision: "approved" });
      await stamp();
    }
    // Findtern invoices the month (salary + $50 payroll fee), the wire lands a few days later, the salary is paid out in INR.
    const salaryMinor = Math.round((f.annualCtc / 12) * 100);
    let invId = (await one(`SELECT id FROM employer_payments WHERE raw->>'kind' = 'manual_invoice' AND raw::text LIKE $1 AND raw::text LIKE $2`, [`%${f.ft}%`, `%${ps}%`]))?.id;
    if (!invId) {
      await setSim(new Date(`${addDays(pe, 2)}T11:00:00+05:30`).getTime());
      const inv = await (await admin()).call("POST", "/api/admin/invoices/payroll", { proposalId: f.ft, period: { start: ps, end: pe },
        lines: [{ key: "salary", label: "Salary", detail: `${ps} to ${pe}`, amountMinor: salaryMinor }, { key: "payroll_fee", label: "Findtern payroll fee", amountMinor: 5000 }],
        dueOn: addDays(pe, 10), note: "Wire to the Findtern USD account." });
      await stamp();
      invId = inv.body?.invoice?.id ?? inv.body?.id;
    }
    if (!invId) continue;
    const wired = addDays(pe, 5 + k);
    if (wired > istDate(Date.now())) continue; // the wire has not landed yet: the invoice stays open
    const paid = await one(`SELECT status FROM employer_payments WHERE id = $1`, [invId]);
    if (paid?.status === "paid") continue;
    await setSim(new Date(`${wired}T16:00:00+05:30`).getTime());
    await (await admin()).call("PATCH", `/api/admin/invoices/payroll/${invId}`, { action: "paid", reference: `WIRE-HP-${ps.replace(/-/g, "")}`, receivedOn: wired });
    await (await admin()).call("POST", "/api/admin/billing/stipends", { internId: f.s.id, kind: "payroll", proposalId: f.ft, amountMinor: salaryMinor * USD_INR, currency: "INR",
      referenceId: `PAY${wired.replace(/-/g, "")}${f.s.id.slice(0, 4)}`, paidOn: wired, notes: `Salary ${ps} to ${pe} (USD ${(salaryMinor / 100).toFixed(2)} at ${USD_INR})` });
    await stamp();
  }
}

/* ── Indian full-time conversions (PPOs): 8.33% of CTC on the standard channel, 1% for an intern hired from a college drive ── */
const ppos = await q(`(SELECT p.id pid, p.employer_id eid, p.drive_id, u.email iemail, e.company_email eemail, p.offer_details->'proposal'->>'jobTitle' t
    FROM proposals p JOIN users u ON u.id = p.intern_id JOIN employers e ON e.id = p.employer_id
    WHERE p.status = 'hired' AND p.currency = 'INR' AND NOT (p.offer_details ? 'fullTimeOffer') AND p.drive_id IS NULL AND e.company_email LIKE '%.test'
      AND NOT EXISTS (SELECT 1 FROM proposals x WHERE x.offer_details->'fullTimeOffer'->>'baseProposalId' = p.id)
    ORDER BY p.created_at LIMIT 3)
  UNION ALL
  (SELECT p.id, p.employer_id, p.drive_id, u.email, e.company_email, p.offer_details->'proposal'->>'jobTitle'
    FROM proposals p JOIN users u ON u.id = p.intern_id JOIN employers e ON e.id = p.employer_id
    WHERE p.status = 'hired' AND p.currency = 'INR' AND NOT (p.offer_details ? 'fullTimeOffer') AND p.drive_id IS NOT NULL AND e.company_email LIKE '%.test'
      AND NOT EXISTS (SELECT 1 FROM proposals x WHERE x.offer_details->'fullTimeOffer'->>'baseProposalId' = p.id)
    ORDER BY p.created_at LIMIT 2)`);
const alreadyPpo = (await one(`SELECT count(*)::int n FROM proposals WHERE currency = 'INR' AND offer_details ? 'fullTimeOffer'`)).n;
for (const [i, h] of (alreadyPpo >= 4 ? [] : ppos).entries()) {
  const ec2 = await as("employer", h.eemail), ic2 = await as("intern", h.iemail);
  await setSim(at(40 - i * 6, 11));
  const up = must(await ec2.call("POST", "/api/uploads", PDF, { raw: true, headers: { "content-type": "application/pdf", "x-document-kind": "offer_letter", "x-file-name": encodeURIComponent(`PPO offer ${i + 1}.pdf`) } }), "upload PPO letter");
  const ctc = [600000, 720000, 840000, 450000, 540000][i];
  const r = await ec2.call("POST", `/api/employer/${h.eid}/full-time-offer`, { proposalId: h.pid, jobTitle: h.t || "Associate Engineer", jobMode: "hybrid", jobLocationCity: "Jaipur", jobLocationState: "Rajasthan",
    timezone: "Asia/Kolkata", shiftFrom: "10:00", shiftTo: "18:00", annualCtc: ctc, ctcCurrency: "INR", startDate: weekday(addDays(istDate(), 14)), offerLetterKey: up.key ?? up.upload?.key });
  await stamp();
  if (!r.ok) continue;
  const ft = (await one(`SELECT id FROM proposals WHERE offer_details->'fullTimeOffer'->>'baseProposalId' = $1`, [h.pid]))?.id;
  if (!ft) continue;
  await setSim(at(38 - i * 6, 15));
  if (!(await ic2.call("PATCH", `/api/proposals/${ft}/status`, { status: "accepted", agreedToTerms: true, agreedToFullTimeTerms: true })).ok) continue;
  await stamp();
  if (i === 2) continue; // accepted, fee not paid yet: shows as due
  await setSim(at(36 - i * 6, 12));
  const pay = await ec2.call("POST", `/api/employer/${h.eid}/payment/razorpay/order`, { currency: "INR", proposalIds: [ft], mode: "upfront", paymentIndex: 0, testPay: true });
  if (!pay.ok) await ec2.call("POST", `/api/employer/${h.eid}/payment/razorpay/order`, { currency: "INR", proposalIds: [ft], mode: "postpaid", paymentIndex: 0, testPay: true });
  await stamp();
}
console.log(`[addon] INR full-time conversions: ${(await one(`SELECT count(*)::int n FROM proposals WHERE currency = 'INR' AND offer_details ? 'fullTimeOffer' AND status = 'hired'`)).n}`);

/* ── Refunds on company orders, each with its credit note, on past dates ── */
const already = (await one(`SELECT count(*)::int n FROM employer_payments WHERE raw ? 'refunds'`)).n;
const orders = already >= 7 ? [] : await q(`SELECT id, order_id, amount_minor, currency, paid_at FROM employer_payments WHERE status = 'paid' AND amount_minor > 0 AND currency = 'INR'
  AND NOT (raw ? 'refunds') ORDER BY paid_at LIMIT 200`);
const picks = [[0.1, "Intern joined two days late"], [1, "Duplicate payment for the same hire"], [0.25, "Internship ended early by mutual agreement"], [0.5, "Hire cancelled before the start date"], [0.15, "Timesheet shortfall for the first month"]];
for (const [i, [share, reason]] of picks.entries()) {
  const o = orders[Math.min(orders.length - 1, 7 + i * 23)];
  if (!o) break;
  const when = Math.max(new Date(o.paid_at).getTime() + 4 * DAY, at(60 - i * 11));
  await setSim(Math.min(when, at(1)));
  await (await admin()).call("POST", `/api/admin/orders/${o.order_id}/refund`, { amountMinor: Math.max(100, Math.round(o.amount_minor * share)), currency: "INR",
    referenceId: `RFND${istDate().replace(/-/g, "")}${i}`, refundedOn: istDate(), reason, idempotencyKey: `addon-refund-${o.id.slice(0, 8)}`, issueCreditNote: true });
  await stamp();
}
/* Timesheet-surplus credits: some rolled into the next payment already; a few refunded to the company instead, one dismissed. */
const resolved = (await one(`SELECT count(*)::int n FROM employer_credits WHERE status IN ('refunded','dismissed')`)).n;
const credits = resolved > 0 ? [] : await q(`SELECT id, created_at FROM employer_credits WHERE status = 'pending' ORDER BY created_at LIMIT 12`);
for (const [i, c] of credits.entries()) {
  if (i % 3 === 2) continue; // left pending: the company can still use it
  await setSim(Math.min(new Date(c.created_at).getTime() + (3 + i) * DAY, at(1)));
  const body = i === 7 ? { action: "dismiss", reason: "Company agreed to keep the hours as paid leave" } : { action: "refund", referenceId: `CRF${istDate().replace(/-/g, "")}${i}`, refundedOn: istDate(), reason: "Surplus hours refunded to the company" };
  await (await admin()).call("POST", `/api/admin/billing/credits/${c.id}`, body);
  await stamp();
}

/* ── Student fee refunds (Intern › Refund): a college student pays the fee by card, then the college's drive covers it ──
 * Needs the server on the Razorpay stub (QA_RAZORPAY_STUB). Admin scans, then sends most refunds: processed, one still at
 * the bank, one the bank refused; one stays eligible and any student who already used the drive interview lands in review. */
const STUB = process.env.QA_RAZORPAY_STUB;
const paidTwice = (await one(`SELECT count(*)::int n FROM intern_payments WHERE gateway = 'razorpay' AND status = 'paid'`)).n;
if (STUB && (await one(`SELECT count(*)::int n FROM payment_refunds WHERE status = 'refunded'`)).n === 0) { // once: re-runs leave the refunds as they are
  const { createHmac } = await import("node:crypto");
  const { STUB_KEY_SECRET } = await import("../lib/razorpay-stub.mjs");
  const studs = await q(`SELECT DISTINCT ON (u.id) u.id, u.email, k.id code_id FROM users u
      JOIN drive_roster_entries e ON e.college_email_norm = lower(u.email) JOIN drive_codes k ON k.entry_id = e.id AND k.status = 'issued'
      JOIN college_memberships m ON m.user_id = u.id AND m.left_at IS NULL
     WHERE u.role = 'intern' AND NOT EXISTS (SELECT 1 FROM intern_payments p WHERE p.intern_id = u.id AND p.status = 'paid')
     ORDER BY u.id OFFSET 8 LIMIT ${paidTwice < 8 ? 14 : 0}`);
  const { deriveDriveCode } = await import("../../src/lib/drives/code-derive.ts");
  for (const [i, st] of studs.entries()) {
    const ic = await as("intern", st.email);
    await setSim(at(50 - i * 5, 10));
    await ic.call("POST", "/api/intern/account-type", { type: "individual" });
    const o = await ic.call("POST", `/api/intern/${st.id}/payment/razorpay/order`, { declaredAdult: true });
    if (!o.ok || !o.body.orderId) continue;
    const pay = await (await fetch(`${STUB}/__stub/capture`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ order_id: o.body.orderId }) })).json();
    const signature = createHmac("sha256", STUB_KEY_SECRET).update(`${o.body.orderId}|${pay.id}`).digest("hex");
    if (!(await ic.call("POST", `/api/intern/${st.id}/payment/razorpay/verify`, { orderId: o.body.orderId, paymentId: pay.id, signature })).ok) continue;
    await stamp();
  }
  // Days later the college's drive code arrives by email; the student redeems it, so the college covers a fee already paid.
  const covered = await q(`SELECT u.id, u.email, p.paid_at, (SELECT k.id FROM drive_roster_entries re JOIN drive_codes k ON k.entry_id = re.id
      WHERE re.college_email_norm = lower(u.email) AND k.status = 'issued' LIMIT 1) code_id
    FROM intern_payments p JOIN users u ON u.id = p.intern_id
    WHERE p.gateway = 'razorpay' AND p.status = 'paid' AND NOT EXISTS (SELECT 1 FROM drive_entitlements e WHERE e.intern_id = u.id) ORDER BY p.paid_at`);
  for (const [i, st] of covered.entries()) {
    if (!st.code_id) continue;
    await setSim(Math.min(new Date(st.paid_at).getTime() + (3 + i) * DAY, at(16)));
    await (await as("intern", st.email)).call("POST", "/api/intern/drive-codes/redeem", { code: deriveDriveCode(st.code_id, "qa-signing-secret-0123456789-abcdefghijklmnop"), declaredAdult: true });
    await stamp();
  }
  // The race the scan exists for: the card payment is captured, the student redeems the college code before the app
  // records the payment, then the payment lands. Same student, both paid.
  const racers = await q(`SELECT DISTINCT ON (u.id) u.id, u.email, k.id code_id FROM users u
      JOIN drive_roster_entries e ON e.college_email_norm = lower(u.email) JOIN drive_codes k ON k.entry_id = e.id AND k.status = 'issued'
     WHERE u.role = 'intern' AND NOT EXISTS (SELECT 1 FROM intern_payments p WHERE p.intern_id = u.id AND p.status = 'paid')
       AND NOT EXISTS (SELECT 1 FROM drive_entitlements d WHERE d.intern_id = u.id)
     ORDER BY u.id DESC LIMIT ${(await one(`SELECT count(*)::int n FROM drive_entitlements d JOIN intern_payments p ON p.intern_id = d.intern_id AND p.gateway = 'razorpay' AND p.status = 'paid'`)).n ? 0 : 20}`);
  for (const [i, st] of racers.entries()) {
    const ic = await as("intern", st.email);
    await setSim(at(45 - i * 2, 10));
    await ic.call("POST", "/api/intern/account-type", { type: "individual" });
    const o = await ic.call("POST", `/api/intern/${st.id}/payment/razorpay/order`, { declaredAdult: true }, { quiet: true });
    if (!o.ok || !o.body.orderId) continue;
    const pay = await (await fetch(`${STUB}/__stub/capture`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ order_id: o.body.orderId }) })).json();
    const red = await ic.call("POST", "/api/intern/drive-codes/redeem", { code: deriveDriveCode(st.code_id, "qa-signing-secret-0123456789-abcdefghijklmnop"), declaredAdult: true });
    await setSim(at(45 - i * 2, 10) + 20 * MIN);
    const signature = createHmac("sha256", STUB_KEY_SECRET).update(`${o.body.orderId}|${pay.id}`).digest("hex");
    const v = await ic.call("POST", `/api/intern/${st.id}/payment/razorpay/verify`, { orderId: o.body.orderId, paymentId: pay.id, signature });
    console.log("[addon] race", st.email, "redeem", red.status, "verify", v.status, JSON.stringify(v.body).slice(0, 160));
    await stamp();
  }
  await setSim(at(14, 11));
  const scan = await (await admin()).call("POST", "/api/admin/refunds", {});
  console.log("[addon] refund scan:", JSON.stringify(scan.body));
  await stamp();
  const due = await q(`SELECT id, amount_minor FROM payment_refunds WHERE status = 'eligible' ORDER BY created_at, id`);
  const modes = ["processed", "processed", "pending", "fail", "processed"];
  for (const [i, rf] of due.entries()) {
    if (i >= modes.length) break; // the rest stay eligible: the admin has not sent them yet
    await setSim(at(12 - i * 2, 12));
    await fetch(`${STUB}/__stub/mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: modes[i] }) });
    await (await admin()).call("POST", `/api/admin/refunds/${rf.id}/initiate`, { confirm: true, amountMinor: rf.amount_minor });
    await stamp();
  }
  // A day or two later Razorpay reports each processed refund through its signed webhook; the pending one is still at the bank.
  const { STUB_WEBHOOK_SECRET } = await import("../lib/razorpay-stub.mjs");
  const sent = await q(`SELECT r.gateway_refund_id id, r.amount_minor amount, p.payment_id FROM payment_refunds r JOIN intern_payments p ON p.id = r.intern_payment_id
    WHERE r.status = 'initiated' AND r.raw->>'status' = 'processed' ORDER BY r.updated_at`);
  for (const [i, rf] of sent.entries()) {
    await setSim(at(9 - i * 2, 15));
    const body = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: rf.id, entity: "refund", payment_id: rf.payment_id, amount: rf.amount, currency: "INR", status: "processed" } } } });
    await fetch(`${BASE}/api/webhooks/razorpay`, { method: "POST", headers: { "content-type": "application/json", "x-razorpay-signature": createHmac("sha256", STUB_WEBHOOK_SECRET).update(body).digest("hex") }, body });
    await stamp();
  }
  await fetch(`${STUB}/__stub/mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "processed" }) });
  console.log("[addon] student refunds:", JSON.stringify(await q(`SELECT status, count(*)::int n, sum(amount_minor)::int minor FROM payment_refunds GROUP BY 1 ORDER BY 1`)));
}

await setSim(Date.now());
writeFileSync(CLOCK, "0");
await q(`UPDATE simclock.cfg SET offset_ms = 0`);
const sum = await one(`SELECT (SELECT count(*) FROM intern_payouts WHERE kind = 'payroll') payroll_payouts,
  (SELECT count(*) FROM employer_payments WHERE raw->>'kind' = 'manual_invoice') payroll_invoices,
  (SELECT count(*) FROM employer_payments WHERE raw ? 'refunds') refunded_orders, (SELECT count(*) FROM credit_notes) credit_notes,
  (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM employer_credits GROUP BY 1) s) credits`);
console.log("[addon]", JSON.stringify(sum), "errors:", JSON.stringify(errors));
await db.end();
