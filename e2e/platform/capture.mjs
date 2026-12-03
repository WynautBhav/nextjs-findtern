#!/usr/bin/env node
/**
 * Every screen, as each role sees it, saved for cross-checking: one browser (headless Chromium), one page at a time.
 * For each page: a 1440-wide full-page screenshot and the page's main text. Plus `truth.json`: plain SQL counts from
 * the same database, per company, per college, per student and for the money, to check every screen against.
 *
 *   BASE=https://findtern.vercel.app DATABASE_URL=<that site's database> OUT=.sim/capture node e2e/platform/capture.mjs
 *
 * Read-only: it signs in and reads pages; it never presses a button that changes anything.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.BASE;
const OUT = process.env.OUT ?? ".sim/capture";
const PASSWORD = "Findtern@2026";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: /127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? "") ? false : { rejectUnauthorized: false } });
await db.connect();
const q = async (s, p = []) => (await db.query(s, p)).rows;
mkdirSync(OUT, { recursive: true });

/* ── truth: plain counts straight from the tables ── */
const truth = {
  students: (await q(`SELECT u.id, u.email, u.first_name || ' ' || u.last_name AS name, u.phone_number AS phone,
      o.extra_data->>'approvalStatus' AS approval, (o.extra_data->>'findternScore')::float AS score, m.college_id,
      (SELECT count(*)::int FROM proposals p WHERE p.intern_id = u.id) AS offers,
      (SELECT count(*)::int FROM proposals p WHERE p.intern_id = u.id AND p.status IN ('hired','completed')) AS hires,
      (SELECT count(*)::int FROM proposals p WHERE p.intern_id = u.id AND p.completion_bonus_at IS NOT NULL) AS completed,
      (SELECT count(*)::int FROM interviews i WHERE i.intern_id = u.id) AS interviews,
      (SELECT count(*)::int FROM timesheets t WHERE t.intern_id = u.id) AS timesheets,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM intern_payouts x WHERE x.intern_id = u.id AND x.status = 'paid') AS paid_out_minor,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM intern_payments x WHERE x.intern_id = u.id AND x.status = 'paid') AS fee_paid_minor
    FROM users u LEFT JOIN intern_onboarding o ON o.user_id = u.id LEFT JOIN college_memberships m ON m.user_id = u.id AND m.status = 'verified'
    WHERE u.role = 'intern' ORDER BY u.email`)),
  employers: (await q(`SELECT e.id, e.company_name, e.company_email,
      (SELECT count(*)::int FROM projects p WHERE p.employer_id = e.id) AS projects,
      (SELECT count(*)::int FROM proposals p WHERE p.employer_id = e.id) AS offers,
      (SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int n FROM proposals p WHERE p.employer_id = e.id GROUP BY 1) s) AS offers_by_status,
      (SELECT count(*)::int FROM interviews i WHERE i.employer_id = e.id) AS interviews,
      (SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int n FROM interviews i WHERE i.employer_id = e.id GROUP BY 1) s) AS interviews_by_status,
      (SELECT count(*)::int FROM employer_payments x WHERE x.employer_id = e.id AND x.status = 'paid') AS paid_orders,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM employer_payments x WHERE x.employer_id = e.id AND x.status = 'paid') AS paid_minor,
      (SELECT count(*)::int FROM timesheets t WHERE t.employer_id = e.id) AS timesheets,
      (SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int n FROM timesheets t WHERE t.employer_id = e.id GROUP BY 1) s) AS timesheets_by_status
    FROM employers e ORDER BY e.company_name`)),
  colleges: (await q(`SELECT c.id, c.name,
      (SELECT count(*)::int FROM college_memberships m WHERE m.college_id = c.id AND m.status = 'verified') AS students,
      (SELECT count(*)::int FROM college_roster r WHERE r.college_id = c.id) AS roster,
      (SELECT count(*)::int FROM college_drives d WHERE d.college_id = c.id) AS drives,
      (SELECT count(*)::int FROM proposals p JOIN college_memberships m ON m.user_id = p.intern_id AND m.college_id = c.id AND m.status = 'verified') AS offers,
      (SELECT count(*)::int FROM proposals p JOIN college_memberships m ON m.user_id = p.intern_id AND m.college_id = c.id AND m.status = 'verified' WHERE p.status IN ('hired','completed')) AS hires,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM college_wallet_entries w WHERE w.college_id = c.id) AS wallet_minor
    FROM colleges c WHERE c.is_partner ORDER BY c.name`)),
  money: (await q(`SELECT
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM employer_payments WHERE status = 'paid') AS employer_paid_minor,
      (SELECT count(*)::int FROM employer_payments WHERE status = 'paid') AS employer_paid_orders,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM intern_payments WHERE status = 'paid') AS intern_fees_minor,
      (SELECT count(*)::int FROM intern_payments WHERE status = 'paid') AS intern_fee_payments,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM intern_payouts WHERE status = 'paid' AND kind = 'stipend') AS stipends_paid_minor,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM intern_payouts WHERE status = 'paid' AND kind = 'completion_bonus') AS bonuses_paid_minor,
      (SELECT count(*)::int FROM intern_payouts WHERE status <> 'paid') AS payouts_open,
      (SELECT count(*)::int FROM credit_notes WHERE status = 'issued') AS credit_notes,
      (SELECT coalesce(sum(amount_minor),0)::bigint FROM credit_notes WHERE status = 'issued') AS credit_notes_minor,
      (SELECT count(*)::int FROM employer_credits) AS employer_credits,
      (SELECT count(*)::int FROM college_seat_batches WHERE status = 'paid') AS seat_batches_paid`))[0],
  counts: (await q(`SELECT
      (SELECT count(*)::int FROM users WHERE role = 'intern') AS students,
      (SELECT count(*)::int FROM employers) AS employers,
      (SELECT count(*)::int FROM projects) AS projects,
      (SELECT count(*)::int FROM proposals) AS proposals,
      (SELECT count(*)::int FROM proposals WHERE completion_bonus_at IS NOT NULL) AS completed_internships,
      (SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int n FROM proposals GROUP BY 1) s) AS proposals_by_status,
      (SELECT count(*)::int FROM interviews) AS interviews,
      (SELECT json_object_agg(status, n) FROM (SELECT status, count(*)::int n FROM interviews GROUP BY 1) s) AS interviews_by_status,
      (SELECT count(*)::int FROM timesheets) AS timesheets,
      (SELECT json_object_agg(coalesce(extra_data->>'approvalStatus','(none)'), n) FROM (SELECT extra_data, count(*)::int n FROM intern_onboarding GROUP BY 1) s) AS approval,
      (SELECT count(*)::int FROM college_drives) AS drives`))[0],
};
writeFileSync(join(OUT, "truth.json"), JSON.stringify(truth, null, 1));

/* ── who to sign in as, and which detail pages ── */
const admin = "ops@seed.findtern.test";
const employers = truth.employers.map((e) => e.company_email);
const tpos = (await q(`SELECT email FROM college_admins ORDER BY email`)).map((r) => r.email);
// Students from every stage: hired, offered, in the pool, waiting, rejected, unpaid; independent and college.
const sample = (await q(`SELECT DISTINCT ON (bucket) email, id FROM (
    SELECT u.email, u.id, (CASE WHEN EXISTS (SELECT 1 FROM proposals p WHERE p.intern_id = u.id AND p.status = 'completed') THEN 'completed'
      WHEN EXISTS (SELECT 1 FROM proposals p WHERE p.intern_id = u.id AND p.status = 'hired') THEN 'hired'
      WHEN EXISTS (SELECT 1 FROM proposals p WHERE p.intern_id = u.id) THEN 'offered'
      WHEN EXISTS (SELECT 1 FROM interviews i WHERE i.intern_id = u.id) THEN 'interviewed'
      ELSE coalesce(o.extra_data->>'approvalStatus','none') END) || (CASE WHEN m.user_id IS NULL THEN '-ind' ELSE '-col' END) || (abs(hashtext(u.id)) % 2)::text AS bucket
    FROM users u LEFT JOIN intern_onboarding o ON o.user_id = u.id LEFT JOIN college_memberships m ON m.user_id = u.id AND m.status = 'verified' WHERE u.role = 'intern') x ORDER BY bucket, email`));
const props = (await q(`SELECT id FROM proposals ORDER BY created_at DESC LIMIT 12`)).map((r) => r.id);

const PAGES = {
  admin: ["/admin/dashboard", "/admin/interns", "/admin/companies", "/admin/projects", "/admin/proposal-tracker", "/admin/meetings", "/admin/master-data",
    "/admin/finance", "/admin/finance/employers", "/admin/finance/candidates", "/admin/finance/colleges", "/admin/finance/invoices", "/admin/finance/intern",
    "/admin/finance/intern/stipend", "/admin/finance/intern/payments", "/admin/finance/intern/invoices", "/admin/finance/intern/bonus", "/admin/finance/intern/promo",
    "/admin/finance/intern/refund", "/admin/finance/intern/guarantee", "/admin/finance/intern/reports", "/admin/billing", "/admin/orders", "/admin/payouts",
    "/admin/transactions", "/admin/invoices", "/admin/employer-invoices", "/admin/intern-invoices", "/admin/refunds", "/admin/colleges", "/admin/drive-overview",
    "/admin/reports", "/admin/reports/money", "/admin/reports/analytics", "/admin/promo-codes", "/admin/ai-interviews", "/admin/cgpa-verifications",
    "/admin/users", "/admin/audit-log", "/admin/notification-history", "/admin/messages",
    ...truth.employers.map((e) => `/admin/companies/${e.id}`), ...truth.colleges.map((c) => `/admin/colleges/${c.id}`),
    ...sample.map((s) => `/admin/interns/${s.id}`), ...props.map((id) => `/admin/proposal-tracker/${id}`)],
  employer: ["/employer/dashboard", "/employer/candidates", "/employer/proposals", "/employer/schedule", "/employer/timesheets", "/employer/orders", "/employer/projects", "/employer/drives", "/employer/cart", "/employer/shortlist"],
  college: ["/college", "/college/students", "/college/master-data", "/college/drives", "/college/approvals", "/college/earnings", "/college/seats", "/college/leave-requests"],
  intern: ["/intern/dashboard", "/intern/proposals", "/intern/interviews", "/intern/timesheets", "/intern/earnings", "/intern/profile", "/intern/notifications"],
};
const LOGIN = { admin: "/api/auth/admin/login", employer: "/api/auth/employer/login", college: "/api/auth/college/login", intern: "/api/auth/login" };

const browser = await chromium.launch({ headless: true });
const index = [];
async function visit(role, email, paths, extra = async () => []) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const res = await ctx.request.post(`${BASE}${LOGIN[role]}`, { data: { email, password: PASSWORD }, headers: { origin: BASE } });
  if (!res.ok()) { index.push({ role, email, error: `login ${res.status()}` }); await ctx.close(); return; }
  const page = await ctx.newPage();
  const all = [...paths, ...(await extra())];
  for (const path of all) {
    const slug = `${role}__${email.split("@")[0]}__${path.replace(/^\//, "").replace(/[^a-z0-9]+/gi, "_")}`.slice(0, 180);
    try {
      const r = await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 90_000 });
      await page.waitForTimeout(600);
      const text = (await page.locator("main").first().innerText({ timeout: 5000 }).catch(() => "")) || (await page.locator("body").innerText());
      writeFileSync(join(OUT, `${slug}.txt`), `URL ${path}\nROLE ${role} ${email}\nSTATUS ${r?.status()}\nFINAL ${page.url().replace(BASE, "")}\n\n${text}`);
      await page.screenshot({ path: join(OUT, `${slug}.png`), fullPage: true });
      index.push({ role, email, path, slug, status: r?.status(), final: page.url().replace(BASE, "") });
    } catch (err) {
      index.push({ role, email, path, slug, error: String(err.message).slice(0, 200) });
    }
  }
  await ctx.close();
}
await visit("admin", admin, PAGES.admin);
for (const e of employers) await visit("employer", e, PAGES.employer, async () => (await q(`SELECT p.id FROM proposals p JOIN employers e ON e.id = p.employer_id WHERE e.company_email = $1 ORDER BY p.created_at DESC LIMIT 4`, [e])).map((r) => `/employer/proposal/${r.id}`));
for (const t of tpos) await visit("college", t, PAGES.college, async () => [
  ...(await q(`SELECT d.id FROM college_drives d JOIN college_admins a ON a.college_id = d.college_id WHERE a.email = $1`, [t])).map((r) => `/college/drives/${r.id}`),
  ...(await q(`SELECT m.user_id FROM college_memberships m JOIN college_admins a ON a.college_id = m.college_id WHERE a.email = $1 AND m.status = 'verified' AND EXISTS (SELECT 1 FROM proposals p WHERE p.intern_id = m.user_id) ORDER BY m.user_id LIMIT 5`, [t])).map((r) => `/college/students/${r.user_id}`),
]);
for (const s of sample) await visit("intern", s.email, PAGES.intern, async () => (await q(`SELECT id FROM proposals WHERE intern_id = $1 ORDER BY created_at DESC LIMIT 2`, [s.id])).map((r) => `/intern/proposals/${r.id}`));
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 1));
console.log(`[capture] ${index.filter((x) => !x.error).length} pages saved, ${index.filter((x) => x.error).length} failed → ${OUT}`);
await browser.close();
await db.end();
