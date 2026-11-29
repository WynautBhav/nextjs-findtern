import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

process.env.SESSION_SECRET ||= "test-session-secret-at-least-32-chars-long";

const { createSession, readSession, IMPERSONATION_TTL_MS } = await import("./session.ts");
const { renewSession } = await import("./session.ts");
const { AUDIT_ACTIONS, describeAudit } = await import("../admin/audit.ts").then(async (m) => ({ AUDIT_ACTIONS: m.AUDIT_ACTIONS, describeAudit: (await import("../admin/audit-details.ts")).describeAudit }));
const { requiredPermissions } = await import("../admin/permissions.ts");

/**
 * Admin "View as college" (read-only). The portal is the college's own, so the one rule that matters is that no
 * college write can run while session.impersonator is set. These are structural checks over every college route and
 * page, so a new route that forgets the guard fails the build; the live flow is exercised against a scratch database in e2e.
 */
const SRC = join(import.meta.dirname, "../..");
const API_COLLEGE = join(SRC, "app/api/college");
const read = (p: string) => readFileSync(join(SRC, p), "utf8");
const walk = (d: string, pick: (n: string) => boolean): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name), pick) : pick(e.name) ? [join(d, e.name)] : []));
const routes = walk(API_COLLEGE, (n) => n === "route.ts");

const VERBS = "GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS";

/** Source with comments removed, so a guard named only in a comment does not satisfy a check. */
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

/** Every HTTP verb a route file exports, in any form: function declaration, `export const POST =`, `export { h as POST }`, re-export. */
function exportedVerbs(src: string): { verb: string; declaration: boolean }[] {
  const code = stripComments(src);
  const out: { verb: string; declaration: boolean }[] = [];
  for (const m of code.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+(${VERBS})\\b`, "g"))) out.push({ verb: m[1], declaration: true });
  for (const m of code.matchAll(new RegExp(`export\\s+(?:const|let|var)\\s+(${VERBS})\\b`, "g"))) out.push({ verb: m[1], declaration: false });
  for (const m of code.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim() ?? "";
      if (new RegExp(`^(${VERBS})$`).test(name)) out.push({ verb: name, declaration: false });
    }
  }
  return out;
}

/** The source of each exported handler, by HTTP verb (comments removed). Only function declarations: see the test that bans the other forms. */
function handlers(src: string): Record<string, string> {
  const code = stripComments(src);
  const out: Record<string, string> = {};
  const marks = [...code.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+(${VERBS})\\b`, "g"))];
  marks.forEach((m, i) => {
    out[m[1]] = code.slice(m.index!, marks[i + 1]?.index ?? code.length);
  });
  return out;
}

test("the verb detector sees every export form, and comments do not count", () => {
  const decl = (src: string) => exportedVerbs(src).map((v) => `${v.verb}:${v.declaration}`);
  assert.deepEqual(decl("export async function POST(req) {}"), ["POST:true"]);
  assert.deepEqual(decl("export function DELETE() {}"), ["DELETE:true"]);
  assert.deepEqual(decl("export const POST = async () => {};"), ["POST:false"]);
  assert.deepEqual(decl("export let PATCH = h;"), ["PATCH:false"]);
  assert.deepEqual(decl("export { handler as PUT };"), ["PUT:false"]);
  assert.deepEqual(decl("export { POST, helper } from \"./x\";"), ["POST:false"]);
  assert.deepEqual(decl("// export const POST = 1;\n/* export function DELETE() {} */\nexport const dynamic = \"force-dynamic\";"), []);
  assert.equal(stripComments("const u = \"https://x.in\"; // requireCollegeMutation(req, \"a\")").includes("requireCollegeMutation"), false);
  assert.equal(stripComments("const u = \"https://x.in\";").includes("https://x.in"), true);
});

test("every college route file exports its verbs as plain function declarations (so the guard checks below can read them)", () => {
  const bad = routes.flatMap((f) => exportedVerbs(readFileSync(f, "utf8")).filter((v) => !v.declaration).map((v) => `${v.verb} ${relative(SRC, f)}`));
  assert.deepEqual(bad, [], "export const POST = ... / export { h as POST } hides the handler from the structural checks: declare `export async function POST`");
});

test("the college route inventory is not empty (the walk found the routes)", () => {
  assert.ok(routes.length >= 15, `found ${routes.length} college routes`);
});

test("every mutating college handler runs requireCollegeMutation and reads its verdict", () => {
  const bad: string[] = [];
  for (const f of routes) {
    for (const [verb, body] of Object.entries(handlers(readFileSync(f, "utf8")))) {
      if (verb === "GET" || verb === "HEAD" || verb === "OPTIONS") continue;
      const label = `${verb} ${relative(SRC, f)}`;
      if (!/requireCollegeMutation\(\s*req\s*,\s*"[\w:]+"\s*\)/.test(body)) bad.push(`${label}: no requireCollegeMutation`);
      else if (!/if\s*\(\s*!\s*\w+\.ok\s*\)\s*return\s+\w+\.response/.test(body)) bad.push(`${label}: verdict not read`);
    }
  }
  assert.deepEqual(bad, [], "a college write must refuse an admin's View-as session: use requireCollegeMutation first");
});

test("no college route and no college guard lets an impersonated session through", () => {
  for (const f of routes) assert.doesNotMatch(readFileSync(f, "utf8"), /allowImpersonated/, relative(SRC, f));
  const guard = read("lib/college/guard.ts");
  assert.doesNotMatch(guard, /allowImpersonated/);
  assert.match(guard, /requireMutation\(\{ req, roles: \["college"\] \}\)/);
  // requireMutation is the one place that refuses it, for every role, unless the caller opts out.
  const mut = read("lib/guards-mutation.ts");
  assert.match(mut, /session\.impersonator && !allowImpersonated/);
});

test("allowImpersonated is used only by the exit route, anywhere in src", () => {
  const files = walk(SRC, (n) => /\.(ts|tsx)$/.test(n) && !n.endsWith(".test.ts")).filter((f) => /allowImpersonated/.test(readFileSync(f, "utf8")));
  assert.deepEqual(files.map((f) => relative(SRC, f)).sort(), ["app/api/admin/impersonate/stop/route.ts", "lib/guards-mutation.ts"]);
});

test("the other routes a college session can write through (uploads, terms, heartbeat) use requireMutation without the opt-out", () => {
  for (const p of ["app/api/uploads/route.ts", "app/api/terms/accept/route.ts", "app/api/presence/heartbeat/route.ts"]) {
    const s = read(p);
    assert.match(s, /requireMutation\(\{[^}]*"college"[^}]*\}\)/, p);
    assert.doesNotMatch(s, /allowImpersonated/, p);
  }
});

test("college GET handlers use the read guard and write nothing, except the artifact audit that branches on the impersonator", () => {
  for (const f of routes) {
    const get = handlers(readFileSync(f, "utf8")).GET;
    if (!get) continue;
    const label = relative(SRC, f);
    assert.match(get, /requireCollegeRead\(\)/, label);
    assert.doesNotMatch(get, /\.(insert|update|delete)\(/, label);
    if (get.includes("auditCollegeView(")) {
      // The officer's audit trail must not gain a row for an admin's viewing: it goes to the admin trail instead.
      assert.ok(get.indexOf("impersonator") !== -1 && get.indexOf("impersonator") < get.indexOf("auditCollegeView("), `${label}: audit must branch on impersonator first`);
      assert.match(get, /impersonate\.college_artifact/, label);
    }
  }
});

test("college pages run no server actions and write only behind the impersonator check", () => {
  const files = [...walk(join(SRC, "app/college"), (n) => /\.tsx?$/.test(n)), ...walk(join(SRC, "components/college"), (n) => /\.tsx?$/.test(n))];
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    assert.doesNotMatch(s, /["']use server["']/, relative(SRC, f));
    assert.doesNotMatch(s, /\.(insert|update|delete)\(\s*schema\./, `${relative(SRC, f)}: a page or component writes directly`);
  }
  const profile = read("app/college/students/[id]/page.tsx");
  assert.match(profile, /if \(profile && !ctx\.session\.impersonator\) \{\s*after\(/, "the profile-view audit row is skipped while viewing as");
});

/**
 * Helpers that write (rows, files, mail, push) and must never run while a college page or layout renders: a render is a GET, and an
 * admin's View-as must leave no trace in the college's data. Checked by name (best effort): ensure* / touch* / record* / log* / notify*
 * / send* / mark* / purge* style helpers found in src/lib, plus the session writers. `auditCollegeView` is the one allowed render
 * writer, and only behind `!ctx.session.impersonator` (asserted in the test above).
 */
const RENDER_WRITERS = [
  "auditCollegeView", "recordAdminAudit", "recordImpersonateStop", "recordAcceptance", "recordPromoUse", "recordAcquire", "recordEmployerRefund",
  "logDriveViewOncePerDay", "logDriveActivity", "ensureGateToken", "ensureReportsFolder", "ensureAdminRoles", "ensureAdminRolesOnce",
  "markOrderPaid", "markInternPaidFlag", "sendNudge", "sendDriveInvites", "sendAndRecordInvites", "sendCancelFile", "sendPush", "sendAccountNotice",
  "sendSmtpMail", "sendPaymentReminders", "notify", "notifyDetailed", "notifyStudent", "notifyStudentOfDecision", "notifyOfficersOfRequest",
  "enqueueTranscript", "enqueueUnreadFallbacks", "purgeExpired", "purgeExpiredRosterImports", "purgeRosterImports", "forgetAccountStatus",
  "revokeSession", "createSession", "withSession", "touchPresence", "touchLastSeen",
];

test("college pages and layouts do not call known writer helpers during render (auditCollegeView only behind the impersonator check)", () => {
  const files = walk(join(SRC, "app/college"), (n) => /\.tsx?$/.test(n));
  assert.ok(files.length >= 15, `found ${files.length} college page/layout files`);
  const bad: string[] = [];
  for (const f of files) {
    const code = stripComments(readFileSync(f, "utf8"));
    for (const name of RENDER_WRITERS) {
      if (!new RegExp(`\\b${name}\\s*\\(`).test(code)) continue;
      const allowed = name === "auditCollegeView" && relative(SRC, f) === join("app/college/students/[id]/page.tsx");
      if (!allowed) bad.push(`${relative(SRC, f)}: ${name}()`);
    }
  }
  assert.deepEqual(bad, [], "a college page or layout must not write while rendering");
});

test("the lib functions college pages import for rendering are not writers (any imported lib function whose body inserts, updates or deletes)", () => {
  const pageFiles = walk(join(SRC, "app/college"), (n) => /\.tsx?$/.test(n));
  const writes = /\.(insert|update|delete)\(|\bexecute\(\s*sql`\s*(insert|update|delete)\b/i;
  const allowed = new Set(["auditCollegeView"]); // asserted behind !impersonator above
  const bad: string[] = [];
  for (const f of pageFiles) {
    const code = stripComments(readFileSync(f, "utf8"));
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/(lib\/[^"]+)"/g)) {
      const libFile = [".ts", ".tsx"].map((x) => join(SRC, m[2] + x)).find((p) => existsSync(p));
      if (!libFile) continue;
      const lib = stripComments(readFileSync(libFile, "utf8"));
      for (const part of m[1].split(",")) {
        const name = part.trim().replace(/^type\s+.*/, "").split(/\s+as\s+/)[0].trim();
        if (!name || allowed.has(name)) continue;
        const decl = new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`).exec(lib);
        if (!decl) continue;
        const rest = lib.slice(decl.index + decl[0].length);
        const next = rest.search(/\n(?:export\s|async function |function )/);
        const body = next === -1 ? rest : rest.slice(0, next);
        if (writes.test(body)) bad.push(`${relative(SRC, f)} imports ${name} (${m[2]}), which writes`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("the college layout shows the read-only banner and skips the officer-only gates while viewing as", () => {
  const layout = read("app/college/layout.tsx");
  assert.match(layout, /banner=\{viewingAs \? <ViewAsBanner kind="college" viewing=\{ctx\.college\.name\} admin=\{viewingAs\.email\} \/> : null\}/);
  assert.match(layout, /\{viewingAs \? null : <AccountGuard role="college" \/>\}/);
  assert.match(layout, /\{viewingAs \? null : <TermsGate role="college"/);
  assert.match(layout, /<ReadOnlyProvider readOnly=\{Boolean\(viewingAs\)\}>/);
  const banner = read("components/admin/view-as-banner.tsx");
  assert.match(banner, /Read-only: you are viewing \$\{viewing\} as an admin/);
});

test("the stand-in officer of a View-as context is never an id that could match a real officer row or be written", () => {
  const scope = read("lib/college/scope.ts");
  assert.match(scope, /if \(session\.impersonator\) return viewAsContext\(session\)/);
  assert.match(scope, /id: `view-as:\$\{session\.impersonator\?\.uid \?\? ""\}`/);
  // The real-officer path is unchanged: it still joins the officer row and refuses an inactive officer or college.
  assert.match(scope, /\.innerJoin\(schema\.colleges, eq\(schema\.colleges\.id, schema\.collegeAdmins\.collegeId\)\)[\s\S]*!row\.admin\.isActive \|\| !row\.college\.isActive/);
});

test("the impersonate route accepts a college by id, 404s an unknown one, stays super-admin only and audits the college id and name", () => {
  const route = read("app/api/admin/impersonate/route.ts");
  assert.match(route, /z\.enum\(\["intern", "employer", "college"\]\)/);
  assert.match(route, /canViewAs\(guard\.session\.uid, guard\.session\.permissions\)/);
  assert.match(route, /status: 404/);
  assert.match(route, /College not found/);
  assert.match(route, /collegeId: targetId, collegeName/);
  assert.match(route, /"\/college"/);
  assert.match(route, /\{ strict: true \}/, "the start entry must be written before the session is issued");
  // Super admin only: no permission rule for the path, so the proxy refuses everyone but "*".
  assert.equal(requiredPermissions("/api/admin/impersonate", "POST"), null);
  assert.equal(requiredPermissions("/api/admin/impersonate/stop", "POST"), null);
  const stop = read("app/api/admin/impersonate/stop/route.ts");
  assert.match(stop, /roles: \["intern", "employer", "college"\], allowImpersonated: true/);
  assert.match(stop, /guard\.session\.role === "college" \? "\/admin\/colleges" : "\/admin\/dashboard"/);
  assert.match(stop, /recordImpersonateStop\(guard\.session\)/);
  assert.match(stop, /revokeSession\(guard\.session\.sid, guard\.session\.exp\)/, "Stop ends the View-as session server-side");
  assert.match(read("lib/admin/impersonation.ts"), /collegeId: session\.uid/);
});

test("the college pages of the admin console show the button to super admins only", () => {
  for (const p of ["app/admin/colleges/page.tsx", "app/admin/colleges/[id]/page.tsx"]) {
    const s = read(p);
    assert.match(s, /canViewAs\(session\?\.uid, (session\?\.)?permissions\)|canViewAs\(session\?\.uid, perms\)/, p);
    assert.match(s, /targetType="college"/, p);
    assert.match(s, /viewAs/, p);
  }
});

test("a college View-as session reads back, expires in an hour, never slides, and an officer one is unchanged", () => {
  const now = Date.now();
  const imp = createSession({ uid: "college-1", role: "college", email: "tpo@jklu.edu.in", impersonator: { uid: "adm-1", email: "ops@findtern.in" }, now, secure: false });
  const token = imp.cookie.split(";")[0].slice("ft_sid=".length);
  const read = readSession(token, now + 1000);
  assert.equal(read?.role, "college");
  assert.equal(read?.uid, "college-1");
  assert.deepEqual(read?.impersonator, { uid: "adm-1", email: "ops@findtern.in" });
  assert.equal(imp.data.exp, now + IMPERSONATION_TTL_MS);
  assert.equal(readSession(token, now + IMPERSONATION_TTL_MS + 1), null);
  assert.equal(renewSession(imp.data, { now: now + 50 * 60_000 }), null);
  // Admin permissions on a college session stay refused.
  const withPerms = createSession({ uid: "ca-1", role: "college", email: "x@y.in", permissions: ["*"], secure: false });
  assert.equal(readSession(withPerms.cookie.split(";")[0].slice("ft_sid=".length)), null);
  // An ordinary officer session carries no impersonator.
  const officer = createSession({ uid: "ca-1", role: "college", email: "x@y.in", secure: false });
  assert.equal(readSession(officer.cookie.split(";")[0].slice("ft_sid=".length))?.impersonator, undefined);
});

test("the session check for a college View-as reads the college row, not an officer, and skips only the password version", () => {
  const facts = read("lib/account-status.ts");
  assert.match(facts, /role === "college" && viewAs\)[\s\S]*from\(schema\.colleges\)\.where\(eq\(schema\.colleges\.id, uid\)\)/);
  const auth = read("lib/auth.ts");
  assert.match(auth, /loadSessionFacts\(session\.role, session\.uid, session\.sid, Boolean\(session\.impersonator\)\)/);
  assert.match(auth, /\(session\.role === "college" && Boolean\(session\.impersonator\)\) \|\| passwordVersionCurrent/);
  // Revocation (logout) still applies: the revoked flag is read on the same statement.
  assert.match(facts, /role === "college" && viewAs\)[\s\S]*revoked: Boolean\(row\?\.revoked\)/);
});

test("a View-as session is re-checked against its admin on every request, and Stop / Sign out end it server-side", () => {
  const auth = read("lib/auth.ts");
  assert.match(auth, /impersonatorPermissions: \(uid\) => currentAdminPermissions\(uid, \{ fresh: true \}\)/, "fresh read, never the 30 s cache");
  assert.match(auth, /isImpersonatorRevoked/);
  const validity = read("lib/session-validity.ts");
  assert.match(validity, /session\.impersonator && \(impersonatorRevoked \|\| !impersonatorPerms \|\| !impersonatorPerms\.includes\("\*"\)\)/);
  assert.match(read("app/api/college/presence/stream/route.ts"), /session\.impersonator && !\(await currentAdminPermissions\(session\.impersonator\.uid, \{ fresh: true \}\)\)\?\.includes\("\*"\)/);
  const logout = read("app/api/auth/logout/route.ts");
  assert.match(logout, /if \(session\?\.impersonator\) \{\s*await recordImpersonateStop\(session\)/);
  assert.match(logout, /revokeSession\(stash\.sid, stash\.exp\)/);
});

test("audit: the View-as actions and the college artifact open have labels and a readable description", () => {
  for (const a of ["impersonate.start", "impersonate.stop", "impersonate.college_artifact"]) assert.ok(a in AUDIT_ACTIONS, a);
  const text = describeAudit("impersonate.college_artifact", { collegeId: "c-1", collegeName: "IIT X", studentId: "u-1", artifact: "recording" });
  assert.equal(typeof text, "string");
});
