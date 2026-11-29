import { test } from "node:test";
import assert from "node:assert/strict";

const { validateSession, sessionVerdict } = await import("./session-validity.ts");

type Checks = Parameters<typeof validateSession>[1];

const session = { sid: "sid-1", uid: "u1", role: "intern", email: "a@gmail.com", exp: Date.now() + 60_000, pv: "pv1" } as Parameters<typeof validateSession>[0];

function checks(over: Partial<Checks> = {}): Checks {
  return {
    isRevoked: async () => false,
    isActive: async () => true,
    isPasswordCurrent: async () => true,
    adminPermissions: async () => undefined,
    impersonatorPermissions: async () => ["*"],
    ...over,
  };
}

test("a valid session passes through unchanged", async () => {
  assert.equal(await validateSession(session, checks()), session);
});

test("a revoked session still fails, even when the account is active and the password current", async () => {
  assert.equal(await validateSession(session, checks({ isRevoked: async (sid) => sid === "sid-1" })), null);
});

test("an inactive account fails", async () => {
  assert.equal(await validateSession(session, checks({ isActive: async () => false })), null);
});

test("a stale password version fails", async () => {
  assert.equal(await validateSession(session, checks({ isPasswordCurrent: async () => false })), null);
});

test("the independent checks start together, not one after another", async () => {
  const started: string[] = [];
  const slow = (name: string, value: boolean) => async () => {
    started.push(name);
    await new Promise((r) => setTimeout(r, 20));
    return value;
  };
  const t0 = Date.now();
  await validateSession(session, checks({
    isRevoked: slow("revoked", false),
    isActive: slow("active", true),
    isPasswordCurrent: slow("pv", true),
  }));
  assert.deepEqual(started, ["revoked", "active", "pv"]);
  assert.ok(Date.now() - t0 < 55, "three 20ms checks must overlap");
});

const admin = { ...session, role: "admin", pv: "pv1" } as typeof session;

test("an admin gets their current permissions", async () => {
  const out = await validateSession(admin, checks({ adminPermissions: async () => ["orders.read"] }));
  assert.deepEqual(out?.permissions, ["orders.read"]);
});

test("a removed admin fails, and so does one whose permission lookup failed", async () => {
  assert.equal(await validateSession(admin, checks({ adminPermissions: async () => null })), null);
  assert.equal(await validateSession(admin, checks({ adminPermissions: async () => undefined })), null);
});

test("a revoked admin session fails even though the permission lookup succeeds", async () => {
  assert.equal(await validateSession(admin, checks({ isRevoked: async () => true, adminPermissions: async () => ["*"] })), null);
});

test("an impersonating admin session does not look up its own admin permissions", async () => {
  let called = false;
  const imp = { ...admin, impersonator: { uid: "a", email: "a@x.in" } } as typeof session;
  const out = await validateSession(imp, checks({ adminPermissions: async () => { called = true; return ["*"]; } }));
  assert.equal(out, imp);
  assert.equal(called, false);
});

// A check that cannot answer (pool timeout, outage) must not let the session through.
test("a check that throws signs the session out", async () => {
  for (const name of ["isRevoked", "isActive", "isPasswordCurrent"] as const) {
    const out = await validateSession(session, checks({ [name]: async () => { throw new Error("timeout exceeded when trying to connect"); } }));
    assert.equal(out, null, `${name} failing must fail closed`);
  }
});

test("an admin whose permissions could not be read is signed out", async () => {
  const admin = { ...session, role: "admin" } as typeof session;
  assert.equal(await validateSession(admin, checks({ adminPermissions: async () => undefined })), null);
});

test("an impersonated admin session never needs the permission read", async () => {
  const viewing = { ...session, role: "admin", impersonator: "root" } as unknown as typeof session;
  assert.equal(await validateSession(viewing, checks({ adminPermissions: async () => undefined })), viewing);
});

test("verdict: a deactivated account with an otherwise good session is 'disabled', everything else 'signed_out'", async () => {
  assert.deepEqual(await sessionVerdict(session, checks({ isActive: async () => false })), { session: null, denied: "disabled" });
  // Revoked or password-changed sessions never learn the account state, even if it is also disabled.
  assert.deepEqual(await sessionVerdict(session, checks({ isActive: async () => false, isRevoked: async () => true })), { session: null, denied: "signed_out" });
  assert.deepEqual(await sessionVerdict(session, checks({ isActive: async () => false, isPasswordCurrent: async () => false })), { session: null, denied: "signed_out" });
  assert.deepEqual(await sessionVerdict(session, checks({ isRevoked: async () => { throw new Error("pool timeout"); } })), { session: null, denied: "signed_out" });
  assert.equal((await sessionVerdict(session, checks())).session, session);
});

test("one shared facts read still means one round trip: the three checks resolve together", async () => {
  let reads = 0;
  const read = async () => { reads++; await new Promise((r) => setTimeout(r, 10)); return { revoked: false, active: true }; };
  const t0 = Date.now();
  let facts: Promise<{ revoked: boolean; active: boolean }> | undefined;
  const once = () => (facts ??= read());
  await validateSession(session, checks({ isRevoked: async () => (await once()).revoked, isActive: async () => (await once()).active, isPasswordCurrent: async () => (await once(), true) }));
  assert.equal(reads, 1);
  assert.ok(Date.now() - t0 < 40, "checks must not run one after another");
});

test("a frozen (on hold) account: the session is rejected at the next request with denied=held, not signed_out", async () => {
  const frozen = checks({ isHeld: async () => true });
  assert.equal(await validateSession(session, frozen), null);
  assert.deepEqual(await sessionVerdict(session, frozen), { session: null, denied: "held", restricted: session, workExempt: false });
});

test("a frozen intern with the work exemption: the verdict carries workExempt, asked only when held", async () => {
  let asked = 0;
  const c = checks({ isHeld: async () => true, isWorkExempt: async () => { asked++; return true; } });
  assert.deepEqual(await sessionVerdict(session, c), { session: null, denied: "held", restricted: session, workExempt: true });
  assert.equal(asked, 1);
  const clean = checks({ isHeld: async () => false, isWorkExempt: async () => { asked++; return true; } });
  assert.equal((await sessionVerdict(session, clean)).session, session);
  assert.equal(asked, 1, "a clean account never asks");
  assert.equal((await sessionVerdict(session, checks({ isHeld: async () => true, isWorkExempt: async () => { throw new Error("db"); } }))).session, null);
  assert.deepEqual(await sessionVerdict(session, checks({ isHeld: async () => true, isWorkExempt: async () => { throw new Error("db"); } })).then((v) => "workExempt" in v && v.workExempt), false);
});

test("unfreezing restores the same session (nothing was revoked)", async () => {
  let held = true;
  const c = checks({ isHeld: async () => held });
  assert.equal(await validateSession(session, c), null);
  held = false;
  assert.equal(await validateSession(session, c), session);
});

test("an admin's View-as session on a frozen account is not blocked; a revoked one still is", async () => {
  const viewAs = { ...session, impersonator: { uid: "a1", email: "admin@findtern.in" } } as typeof session;
  assert.equal(await validateSession(viewAs, checks({ isHeld: async () => true })), viewAs);
  assert.equal(await validateSession(viewAs, checks({ isHeld: async () => true, isRevoked: async () => true })), null);
});

test("held beats nothing: disabled still reports disabled first", async () => {
  assert.deepEqual(await sessionVerdict(session, checks({ isActive: async () => false, isHeld: async () => true })), { session: null, denied: "disabled" });
});

// A View-as session lives only as long as the admin who started it: still there, still a super admin, still signed in.
const viewAsSession = { ...session, impersonator: { uid: "a1", email: "admin@findtern.in" } } as typeof session;

test("View as: a good session needs the impersonating admin read for that admin's uid", async () => {
  let asked: string | undefined;
  const out = await validateSession(viewAsSession, checks({ impersonatorPermissions: async (uid) => { asked = uid; return ["*"]; } }));
  assert.equal(out, viewAsSession);
  assert.equal(asked, "a1");
});

test("View as: a removed, demoted or unreadable admin ends the session like an expired one", async () => {
  for (const perms of [null, undefined, [], ["orders.read"]] as const) {
    const verdict = await sessionVerdict(viewAsSession, checks({ impersonatorPermissions: async () => perms as string[] | null | undefined }));
    assert.deepEqual(verdict, { session: null, denied: "signed_out" }, `perms ${JSON.stringify(perms)}`);
  }
});

test("View as: the admin's own session being revoked ends it; an unrevoked or unknowable stash does not", async () => {
  assert.equal(await validateSession(viewAsSession, checks({ isImpersonatorRevoked: async () => true })), null);
  assert.equal(await validateSession(viewAsSession, checks({ isImpersonatorRevoked: async () => false })), viewAsSession);
  assert.equal(await validateSession(viewAsSession, checks({ isImpersonatorRevoked: async () => { throw new Error("db"); } })), null, "a failed read fails closed");
});

test("View as: applies to intern, employer and college sessions alike", async () => {
  for (const role of ["intern", "employer", "college"]) {
    const s = { ...viewAsSession, role } as typeof session;
    assert.equal(await validateSession(s, checks({ impersonatorPermissions: async () => null })), null, role);
    assert.equal(await validateSession(s, checks()), s, role);
  }
});

test("a plain (not View-as) session never reads the impersonator", async () => {
  let called = false;
  await validateSession(session, checks({ impersonatorPermissions: async () => { called = true; return null; }, isImpersonatorRevoked: async () => { called = true; return true; } }));
  assert.equal(called, false);
});
