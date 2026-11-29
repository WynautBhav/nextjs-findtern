import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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

/** The source of each exported handler, by HTTP verb. */
function handlers(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const marks = [...src.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)];
  marks.forEach((m, i) => {
    out[m[1]] = src.slice(m.index!, marks[i + 1]?.index ?? src.length);
  });
  return out;
}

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
  assert.match(stop, /isCollege \? "\/admin\/colleges" : "\/admin\/dashboard"/);
  assert.match(stop, /collegeId: guard\.session\.uid/);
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

test("audit: the View-as actions and the college artifact open have labels and a readable description", () => {
  for (const a of ["impersonate.start", "impersonate.stop", "impersonate.college_artifact"]) assert.ok(a in AUDIT_ACTIONS, a);
  const text = describeAudit("impersonate.college_artifact", { collegeId: "c-1", collegeName: "IIT X", studentId: "u-1", artifact: "recording" });
  assert.equal(typeof text, "string");
});
