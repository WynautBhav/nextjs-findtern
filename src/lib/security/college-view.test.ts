import assert from "node:assert/strict";
import { test } from "node:test";

process.env.SESSION_SECRET ||= "test-session-secret-at-least-32-chars-long";
const { createSession } = await import("./session.ts");
const { collegeViewCookieHeader } = await import("./college-view.ts");

const tok = (c: string) => c.split(";")[0].split("=").slice(1).join("=");
const admin = tok(createSession({ uid: "a1", role: "admin", email: "a@f.in", permissions: ["*"] }).cookie);
const view = tok(createSession({ uid: "c1", role: "college", email: "", impersonator: { uid: "a1", email: "a@f.in" } }).cookie);
const internView = tok(createSession({ uid: "i1", role: "intern", email: "i@x.in", impersonator: { uid: "a1", email: "a@f.in" } }).cookie);
const officer = tok(createSession({ uid: "o1", role: "college", email: "o@c.in" }).cookie);
const jar = (sid: string, v?: string) => `ft_csrf=abc; ft_sid=${sid}${v ? `; ft_view=${v}` : ""}`;

test("college view: the college portal sees the view session as ft_sid, the admin cookie stays out", () => {
  for (const p of ["/college", "/college/students", "/api/college/roster"]) {
    assert.equal(collegeViewCookieHeader(p, jar(admin, view)), `ft_csrf=abc; ft_sid=${view}`, p);
  }
});

test("college view: admin pages and other APIs keep the admin session", () => {
  for (const p of ["/admin/colleges", "/api/admin/colleges", "/collegex", "/api/colleges", "/intern/dashboard"]) assert.equal(collegeViewCookieHeader(p, jar(admin, view)), null, p);
});

test("college view: no swap without a valid View-as college token", () => {
  assert.equal(collegeViewCookieHeader("/college", jar(admin)), null);
  assert.equal(collegeViewCookieHeader("/college", jar(admin, officer)), null, "an officer login is not a View-as");
  assert.equal(collegeViewCookieHeader("/college", jar(admin, `${view}x`)), null, "tampered");
  assert.equal(collegeViewCookieHeader("/college", jar(admin, internView)), null, "wrong role");
});

test("college view: the exit route swaps unless ft_sid is itself a View-as (intern/employer exit keeps working)", () => {
  assert.equal(collegeViewCookieHeader("/api/admin/impersonate/stop", jar(admin, view)), `ft_csrf=abc; ft_sid=${view}`);
  assert.equal(collegeViewCookieHeader("/api/admin/impersonate/stop", jar(internView, view)), null);
});
