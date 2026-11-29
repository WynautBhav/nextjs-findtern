import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { revokeSession } from "@/lib/account-status";
import { withLogout } from "@/lib/auth";
import { ADMIN_STASH_COOKIE, clearAdminStash, clearCollegeViewCookie, recordImpersonateStop, restoreAdminCookie } from "@/lib/admin/impersonation";
import { VIEW_HEADER } from "@/lib/security/college-view";
import { requireMutation } from "@/lib/guards-mutation";
import { readSession } from "@/lib/security/session";

/** Exit "View as": restore the stashed admin session, or sign out. */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["intern", "employer", "college"], allowImpersonated: true });
  if (!guard.ok) return guard.response;
  if (!guard.session.impersonator) return NextResponse.json({ error: "Not viewing as anyone" }, { status: 400 });

  const stashed = (await cookies()).get(ADMIN_STASH_COOKIE)?.value;
  const admin = readSession(stashed);

  // Not strict: leaving "view as" must never fail because the audit insert did.
  await recordImpersonateStop(guard.session);

  // End the View-as session itself, so a copy of its cookie is dead the moment Stop is pressed (not at its 1 h expiry).
  try {
    await revokeSession(guard.session.sid, guard.session.exp);
  } catch (e) {
    console.error("impersonate/stop: could not record the revoked View-as session", e);
  }

  // View as college on its own cookie (the proxy swapped ft_view in): drop that cookie only; the admin's ft_sid was never
  // replaced, so it is left alone. A forged header only skips the sign-out below for a session that is already revoked.
  if (guard.session.role === "college" && req.headers.get(VIEW_HEADER) === "college") {
    const res = NextResponse.json({ ok: true, redirect: `/admin/colleges/${encodeURIComponent(guard.session.uid)}`, closeTab: true });
    await clearCollegeViewCookie(res);
    return res;
  }

  // The stash must be a live admin session for the same admin who started.
  if (!stashed || !admin || admin.role !== "admin" || admin.uid !== guard.session.impersonator.uid) {
    const res = NextResponse.json({ ok: true, redirect: "/admin/login" });
    await clearAdminStash(res);
    return withLogout(res);
  }

  // A college is viewed from the Colleges tab: Stop lands back there.
  const res = NextResponse.json({ ok: true, redirect: guard.session.role === "college" ? "/admin/colleges" : "/admin/dashboard" });
  await restoreAdminCookie(res, stashed, admin.exp);
  await clearAdminStash(res);
  return res;
}
