import { NextResponse } from "next/server";

import { ADMIN_STASH_COOKIE, clearAdminStash, recordImpersonateStop } from "@/lib/admin/impersonation";
import { recordAdminAudit } from "@/lib/admin/audit";
import { revokeSession } from "@/lib/account-status";
import { getDb } from "@/lib/db";
import { withLogout } from "@/lib/auth";
import { readCookie, readSession, sameOriginOrCsrf } from "@/lib/security/session";

export async function POST(req: Request) {
  // Cookie-authenticated, so a forged cross-site POST could sign the user out.
  if (!sameOriginOrCsrf(req.headers, req.url)) {
    return NextResponse.json({ error: "Invalid or missing CSRF token" }, { status: 403 });
  }
  // Revoke the session id first, so a copy of the cookie is dead too, then clear it here.
  const session = readSession(readCookie(req.headers.get("cookie")));
  if (session?.sid) {
    try {
      await revokeSession(session.sid, session.exp);
    } catch (e) {
      console.error("logout: could not record the revoked session", e);
    }
  }
  // The route is shared by every role; only an admin's sign-out belongs in the admin audit log.
  if (session?.role === "admin") {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "auth.admin_logout", targetType: "admin", targetId: session.uid });
  }
  // Signing out while "viewing as" someone ends the whole thing: close the View-as in the admin trail (as Stop does), and sign the
  // admin out too (their stashed session is revoked, not just forgotten), so a copy of that token is dead as well.
  if (session?.impersonator) {
    await recordImpersonateStop(session);
    const stash = readSession(readCookie(req.headers.get("cookie"), ADMIN_STASH_COOKIE));
    if (stash && stash.role === "admin" && stash.uid === session.impersonator.uid) {
      try {
        await revokeSession(stash.sid, stash.exp);
      } catch (e) {
        console.error("logout: could not record the revoked admin session", e);
      }
      await recordAdminAudit(getDb(), { adminId: stash.uid, action: "auth.admin_logout", targetType: "admin", targetId: stash.uid });
    }
  }
  const res = NextResponse.json({ ok: true });
  await clearAdminStash(res);
  return withLogout(res);
}
