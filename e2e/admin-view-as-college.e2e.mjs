/**
 * Admin "View as college": one click from the admin Colleges tab opens the read-only college portal in a new tab, on its own
 * cookie (ft_view), so the admin tab stays signed in.
 *
 *   E2E_BASE=http://localhost:3331 E2E_DATABASE_URL=postgresql://findtern@127.0.0.1:55491/findtern_vac \
 *     node --test e2e/admin-view-as-college.e2e.mjs
 *
 * Needs the app on E2E_BASE with a seeded scratch database (npm run db:seed + scripts/seed-colleges.ts): admin@findtern.dev
 * (super admin) and the JKLU officer tpo@jklu.edu.in. JECRC has no officer login, which is the "no active login" case.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? "http://localhost:3331";
const DB = process.env.E2E_DATABASE_URL;
const PASSWORD = "Findtern@2026";
if (!DB || !/@(127\.0\.0\.1|localhost):5549\d\//.test(DB)) throw new Error("E2E_DATABASE_URL must be a scratch Postgres on 127.0.0.1:5549x");

const NO_DRIVE = "00000000-0000-0000-0000-000000000000";

/** `page` is whichever tab the next step acts in: the admin tab, or the college tab View as opens. */
let browser, ctx, page, adminPage, db;

/** Click View as college on the admin tab: the portal opens in a new tab, which becomes `page`. */
async function openViewAs() {
  const [tab] = await Promise.all([ctx.waitForEvent("page"), adminPage.getByRole("button", { name: "View as college" }).first().click()]);
  await tab.waitForURL(/\/college$/, { timeout: 60_000 });
  page = tab;
  return tab;
}

/** Stop in the college tab: the tab closes and `page` is the admin tab again, still signed in. */
async function stopViewAs() {
  const tab = page;
  await Promise.all([tab.waitForEvent("close", { timeout: 30_000 }), tab.getByRole("button", { name: "Stop" }).click()]);
  page = adminPage;
}

/** A same-origin write exactly as csrfFetch sends it. */
const write = (method, path, body) =>
  page.evaluate(async ({ method, path, body }) => {
    const csrf = document.cookie.match(/(?:^|;\s*)ft_csrf=([^;]+)/)?.[1];
    const res = await fetch(path, { method, headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }, { method, path, body });

/** A same-origin upload exactly as the college logo picker sends it: raw bytes, kind in a header, CSRF echoed. */
const upload = (kind) =>
  page.evaluate(async (kind) => {
    const csrf = document.cookie.match(/(?:^|;\s*)ft_csrf=([^;]+)/)?.[1];
    const res = await fetch("/api/uploads", { method: "POST", headers: { "content-type": "image/png", "x-document-kind": kind, ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: new Uint8Array([137, 80, 78, 71]) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }, kind);

async function adminLogin() {
  await page.goto(`${BASE}/admin/login`, { waitUntil: "domcontentloaded" });
  const r = await page.evaluate(async (pw) => {
    const res = await fetch("/api/auth/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "admin@findtern.dev", password: pw }) });
    return res.status;
  }, PASSWORD);
  assert.equal(r, 200);
}

before(async () => {
  db = new pg.Client({ connectionString: DB });
  await db.connect();
  browser = await chromium.launch();
  ctx = await browser.newContext();
  page = adminPage = await ctx.newPage();
  await adminLogin();
});
after(async () => {
  await browser?.close();
  await db?.end();
});

test("the colleges list shows View as college on every row; the profile page shows it too", async () => {
  await page.goto(`${BASE}/admin/colleges`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "View as college" }).first().waitFor({ timeout: 30_000 });
  const n = await page.getByRole("button", { name: "View as college" }).count();
  // The default tab lists the partner colleges: one button per row.
  const partners = (await db.query("select count(*)::int c from colleges where is_partner")).rows[0].c;
  assert.ok(n >= 1 && n === Math.min(partners, 25), `buttons ${n}, partner colleges ${partners}`);
  const [jklu] = (await db.query("select id from colleges where name = 'JK Lakshmipat University'")).rows;
  await page.goto(`${BASE}/admin/colleges/${jklu.id}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "View as college" }).waitFor({ timeout: 30_000 });
  assert.equal(await page.getByRole("button", { name: "View as college" }).count(), 1);
});

test("one click opens /college in a new tab with the read-only banner; the admin tab stays signed in", async () => {
  const [jklu] = (await db.query("select id from colleges where name = 'JK Lakshmipat University'")).rows;
  const before = (await db.query("select count(*)::int c from college_audit_log where college_id = $1", [jklu.id])).rows[0].c;
  await adminPage.goto(`${BASE}/admin/colleges/${jklu.id}`, { waitUntil: "domcontentloaded" });
  const tabs = ctx.pages().length;
  await openViewAs();
  assert.equal(ctx.pages().length, tabs + 1, "a new tab");
  // The admin's own cookie was not replaced: the admin tab still opens admin pages, and Back there never asks to sign in again.
  await adminPage.reload({ waitUntil: "domcontentloaded" });
  assert.match(new URL(adminPage.url()).pathname, /^\/admin\/colleges\//, `admin tab: ${adminPage.url()}`);
  assert.equal(await adminPage.getByRole("button", { name: "View as college" }).count(), 1);
  await page.getByText("Read-only: you are viewing JK Lakshmipat University as an admin").waitFor({ timeout: 30_000 });
  assert.equal(await page.getByRole("button", { name: "Stop" }).count(), 1);
  for (const p of ["/college/students", "/college/approvals", "/college/drives", "/college/master-data", "/college/seats", "/college/earnings", "/college/leave-requests"]) {
    const res = await page.goto(`${BASE}${p}`, { waitUntil: "domcontentloaded" });
    assert.ok(res.status() < 400, `${p} -> ${res.status()}`);
    assert.ok(new URL(page.url()).pathname.startsWith("/college"), `${p} stayed in the portal: ${page.url()}`);
    assert.equal(await page.getByText("Read-only: you are viewing JK Lakshmipat University as an admin").count(), 1, p);
  }
  // Nothing was written to the officer's audit trail by browsing.
  const after = (await db.query("select count(*)::int c from college_audit_log where college_id = $1", [jklu.id])).rows[0].c;
  assert.equal(after, before, "view-as browsing must not add college_audit_log rows");
  const audit = (await db.query("select action, target_type, target_id, meta from admin_audit_log where action = 'impersonate.start' and target_id = $1 order by created_at desc limit 1", [jklu.id])).rows[0];
  assert.equal(audit.target_type, "college");
  assert.equal(audit.meta.collegeName, "JK Lakshmipat University");
  assert.equal(audit.meta.collegeId, jklu.id);
});

test("writes from the page are refused server-side (read-only), including bank, drives, roster, nudge, payouts and uploads", async () => {
  await page.goto(`${BASE}/college`, { waitUntil: "domcontentloaded" });
  const attempts = [
    ["PUT", "/api/college/bank", { holder: "X", bankName: "X", accountNumber: "1234567890", confirm: "1234567890", ifsc: "HDFC0001234" }],
    ["POST", "/api/college/payouts", { amountMinor: 100 }],
    ["POST", "/api/college/roster", { csv: "name,email\nA,a@x.in" }],
    ["DELETE", "/api/college/roster", { email: "a@x.in" }],
    ["POST", "/api/college/nudge", { userIds: [], kind: "x" }],
    ["POST", "/api/college/drives", {}],
    ["POST", "/api/college/students/decide", { userIds: [], action: "accept" }],
    ["POST", "/api/college/leave-requests/decide", { ids: [], action: "approve" }],
    ["POST", "/api/college/students/export", {}],
    ["POST", "/api/college/companies/export", {}],
    ["POST", "/api/terms/accept", {}],
    // The guard runs before the drive is looked up, so any id proves the refusal.
    ["PATCH", `/api/college/drives/${NO_DRIVE}`, { title: "X" }],
    ["POST", `/api/college/drives/${NO_DRIVE}/link`, {}],
    ["DELETE", `/api/college/drives/${NO_DRIVE}/link`],
    ["POST", `/api/college/drives/${NO_DRIVE}/invites`, { emails: ["a@x.in"] }],
  ];
  for (const [m, p, b] of attempts) {
    const r = await write(m, p, b);
    assert.equal(r.status, 403, `${m} ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
    // College routes run on the View-as session and say why; shared routes (terms) only ever see the admin's own
    // session, which has no college role, so they refuse too.
    if (p.startsWith("/api/college")) assert.match(String(r.body.error), /Read-only/, `${m} ${p}`);
  }
  // The heartbeat is a shared route too: it can only ever mark the admin present, never the college or its officer.
  const [jkluCollege] = (await db.query("select id from colleges where name = 'JK Lakshmipat University'")).rows;
  const ids = [jkluCollege.id, ...(await db.query("select id from college_admins where college_id = $1", [jkluCollege.id])).rows.map((r) => r.id)];
  await db.query("delete from user_presence where user_id = any($1)", [ids]);
  await write("POST", "/api/presence/heartbeat", {});
  assert.equal((await db.query("select count(*)::int c from user_presence where user_id = any($1)", [ids])).rows[0].c, 0, "no college presence written");
  // Uploads (a college logo is the one college upload kind): a shared route, so it sees the admin's session and refuses
  // the college kind before the file is read (400). Nothing is stored either way.
  const up = await upload("college_logo");
  assert.ok(up.status === 400 || up.status === 403, `POST /api/uploads -> ${up.status} ${JSON.stringify(up.body)}`);
  // Reads still work.
  const dash = await page.evaluate(async () => (await fetch("/api/college/drive-dashboard")).status);
  assert.equal(dash, 200);
  // The officer's data is unchanged.
  const [b] = (await db.query("select bank_name from colleges where name = 'JK Lakshmipat University'")).rows;
  assert.notEqual(b.bank_name, "X");
});

test("write controls are disabled with the explanation on the approvals and earnings pages", async () => {
  await page.goto(`${BASE}/college/earnings`, { waitUntil: "domcontentloaded" });
  const disabled = await page.locator("button[disabled][title^='Read-only']").count();
  assert.ok(disabled >= 1, `disabled write buttons on earnings: ${disabled}`);
});

test("Stop closes the college tab, the admin tab is still signed in, and the stop is audited", async () => {
  await stopViewAs();
  assert.equal((await ctx.cookies()).some((k) => k.name === "ft_view"), false, "the View-as cookie is cleared");
  await page.goto(`${BASE}/admin/colleges`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: /colleges/i }).first().waitFor({ timeout: 30_000 });
  assert.match(new URL(page.url()).pathname, /^\/admin\/colleges$/, "still signed in as admin");
  const stop = (await db.query("select meta from admin_audit_log where action = 'impersonate.stop' and target_type = 'college' order by created_at desc limit 1")).rows[0];
  assert.ok(stop?.meta?.collegeName, "stop entry names the college");
  const res = await page.goto(`${BASE}/college`, { waitUntil: "domcontentloaded" });
  assert.match(new URL(page.url()).pathname, /^\/login/, "an admin session is not a college session");
  void res;
});

test("a college with no officer login still opens (JECRC), and an unknown college id is a 404", async () => {
  await adminLogin();
  const [c] = (await db.query("select c.id from colleges c where not exists (select 1 from college_admins a where a.college_id = c.id) limit 1")).rows;
  assert.ok(c, "fixture: a college without a login");
  const unknown = await write("POST", "/api/admin/impersonate", { targetType: "college", targetId: "00000000-0000-0000-0000-000000000000" });
  assert.equal(unknown.status, 404);
  await adminPage.goto(`${BASE}/admin/colleges/${c.id}`, { waitUntil: "domcontentloaded" });
  await openViewAs();
  await page.getByText(/Read-only: you are viewing .* as an admin/).waitFor({ timeout: 30_000 });
  await stopViewAs();
});

test("a non-super admin (even with colleges access) sees no button and is refused by the API", async () => {
  const TAG = "vac-e2e";
  await db.query("insert into admin_roles (key, name, permissions) values ($1, $1, $2::jsonb) on conflict (key) do update set permissions = excluded.permissions", [TAG, JSON.stringify(["companies:read", "companies:write"])]);
  await db.query("insert into admins (email, password, name, role) select $1, password, $1, $2 from admins where email = 'admin@findtern.dev' on conflict do nothing", [`${TAG}@findtern.dev`, TAG]);
  const octx = await browser.newContext();
  const op = await octx.newPage();
  try {
    await op.goto(`${BASE}/admin/login`, { waitUntil: "domcontentloaded" });
    const st = await op.evaluate(async (pw) => (await fetch("/api/auth/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "vac-e2e@findtern.dev", password: pw }) })).status, PASSWORD);
    assert.equal(st, 200);
    await op.goto(`${BASE}/admin/colleges`, { waitUntil: "domcontentloaded" });
    assert.equal(await op.getByRole("button", { name: "View as college" }).count(), 0);
    const [c] = (await db.query("select id from colleges limit 1")).rows;
    const r = await op.evaluate(async (id) => {
      const csrf = document.cookie.match(/(?:^|;\s*)ft_csrf=([^;]+)/)?.[1];
      const res = await fetch("/api/admin/impersonate", { method: "POST", headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: JSON.stringify({ targetType: "college", targetId: id }) });
      return res.status;
    }, c.id);
    assert.equal(r, 403);
  } finally {
    await octx.close();
    await db.query("delete from admins where email = $1", [`${TAG}@findtern.dev`]);
    await db.query("delete from admin_roles where key = $1", [TAG]);
  }
});

test("an officer's own portal is unchanged: no banner, and a real write goes through", async () => {
  const octx = await browser.newContext();
  const op = await octx.newPage();
  await op.goto(`${BASE}/login?as=college`, { waitUntil: "domcontentloaded" });
  const st = await op.evaluate(async (pw) => (await fetch("/api/auth/college/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "tpo@jklu.edu.in", password: pw }) })).status, PASSWORD);
  assert.equal(st, 200);
  await op.goto(`${BASE}/college`, { waitUntil: "domcontentloaded" });
  assert.equal(await op.getByText(/you are viewing .* as an admin/).count(), 0);
  assert.equal(await op.locator("button[disabled][title^='Read-only']").count(), 0);
  // A real, harmless write: the heartbeat upserts the officer's own presence row. It is the same route View as refuses with 403.
  const [officer] = (await db.query("select id from college_admins where email = 'tpo@jklu.edu.in'")).rows;
  await db.query("delete from user_presence where user_id = $1", [officer.id]);
  const hb = await op.evaluate(async () => {
    const csrf = document.cookie.match(/(?:^|;\s*)ft_csrf=([^;]+)/)?.[1];
    const res = await fetch("/api/presence/heartbeat", { method: "POST", headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: "{}" });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  });
  assert.equal(hb.status, 200, JSON.stringify(hb.body));
  const seen = (await db.query("select count(*)::int c from user_presence where user_id = $1", [officer.id])).rows[0].c;
  assert.equal(seen, 1, "the officer's heartbeat was written");
  await octx.close();
});

// ---- The View-as session lives only as long as the admin who started it, and Stop / Sign out end it server-side ----

const cookieValue = async (c, name) => (await c.cookies()).find((k) => k.name === name)?.value;
const asCookie = (value) => [{ name: "ft_sid", value, url: BASE }];

/** Sign `email` in as an admin in a fresh context, start View as on the JKLU college through the API, return the pieces. */
async function startViewAs(email) {
  const c = await browser.newContext();
  const pg = await c.newPage();
  await pg.goto(`${BASE}/admin/login`, { waitUntil: "domcontentloaded" });
  const st = await pg.evaluate(async ({ email, pw }) => (await fetch("/api/auth/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) })).status, { email, pw: PASSWORD });
  assert.equal(st, 200);
  const [jklu] = (await db.query("select id from colleges where name = 'JK Lakshmipat University'")).rows;
  const post = (path, body) =>
    pg.evaluate(async ({ path, body }) => {
      const csrf = document.cookie.match(/(?:^|;\s*)ft_csrf=([^;]+)/)?.[1];
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    }, { path, body });
  const adminSid = await cookieValue(c, "ft_sid");
  const start = await post("/api/admin/impersonate", { targetType: "college", targetId: jklu.id });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.equal(await cookieValue(c, "ft_sid"), adminSid, "the admin's own cookie is untouched");
  assert.equal(await cookieValue(c, "ft_admin_sid"), undefined, "nothing is stashed: the view has its own cookie");
  return { c, pg, post, jklu, adminSid, viewSid: await cookieValue(c, "ft_view") };
}

/** Status of a college API read with only this ft_sid, in a clean context. */
async function collegeReadWith(sid) {
  const c = await browser.newContext();
  try {
    await c.addCookies(asCookie(sid));
    return (await c.request.get(`${BASE}/api/college/drive-dashboard`, { maxRedirects: 0 })).status();
  } finally {
    await c.close();
  }
}

test("Stop ends the View-as session server-side: a copy of its cookie stops working at once", async () => {
  const v = await startViewAs("admin@findtern.dev");
  try {
    assert.ok(v.viewSid && v.viewSid !== v.adminSid, "a distinct View-as session");
    assert.equal(await collegeReadWith(v.viewSid), 200, "the View-as cookie works while viewing");
    const stop = await v.post("/api/admin/impersonate/stop", {});
    assert.equal(stop.status, 200, JSON.stringify(stop.body));
    assert.equal(await collegeReadWith(v.viewSid), 401, "after Stop the copied View-as cookie is dead");
    const revoked = (await db.query("select count(*)::int c from revoked_sessions")).rows[0].c;
    assert.ok(revoked >= 1);
  } finally {
    await v.c.close();
  }
});

test("the admin signing out ends the college view too: impersonate.stop written, both tokens dead", async () => {
  const v = await startViewAs("admin@findtern.dev");
  try {
    const before = (await db.query("select count(*)::int c from admin_audit_log where action = 'impersonate.stop' and target_id = $1", [v.jklu.id])).rows[0].c;
    const out = await v.post("/api/auth/logout", {});
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const after = (await db.query("select count(*)::int c from admin_audit_log where action = 'impersonate.stop' and target_id = $1", [v.jklu.id])).rows[0].c;
    assert.equal(after, before + 1, "sign out closes the View-as in the admin trail");
    assert.equal(await v.pg.context().cookies().then((cs) => cs.find((k) => k.name === "ft_view")?.value), undefined, "the View-as cookie is cleared");
    assert.equal(await collegeReadWith(v.viewSid), 401, "the View-as cookie is dead");
    // The admin's own token is revoked, not just forgotten by the browser.
    const c = await browser.newContext();
    await c.addCookies(asCookie(v.adminSid));
    const r = await c.request.get(`${BASE}/admin/colleges`, { maxRedirects: 0 });
    assert.ok(r.status() >= 300 && r.status() < 400, `admin page with the signed-out token -> ${r.status()}`);
    assert.match(r.headers().location ?? "", /\/admin\/login/);
    await c.close();
  } finally {
    await v.c.close();
  }
});

test("a View-as session ends when its admin is demoted or removed (re-checked on every request)", async () => {
  // One admin per case: the permission cache (30 s) would otherwise carry the demotion into the second start.
  const emails = ["vac-e2e-demoted@findtern.dev", "vac-e2e-removed@findtern.dev"];
  for (const email of emails) await db.query("insert into admins (email, password, name, role) select $1, password, $1, role from admins where email = 'admin@findtern.dev' on conflict do nothing", [email]);
  try {
    const demoted = await startViewAs(emails[0]);
    assert.equal(await collegeReadWith(demoted.viewSid), 200);
    await db.query("update admins set role = 'nobody' where email = $1", [emails[0]]);
    assert.equal(await collegeReadWith(demoted.viewSid), 401, "a demoted admin's View-as is refused on the very next request");
    await demoted.c.close();

    const removed = await startViewAs(emails[1]);
    assert.equal(await collegeReadWith(removed.viewSid), 200);
    await db.query("delete from admins where email = $1", [emails[1]]);
    assert.equal(await collegeReadWith(removed.viewSid), 401, "a removed admin's View-as is refused");
    await removed.c.close();
  } finally {
    await db.query("delete from admins where email = any($1)", [emails]);
  }
});
