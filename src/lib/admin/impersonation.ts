import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { currentAdminPermissions } from "@/lib/account-status";
import { recordAdminAudit } from "@/lib/admin/audit";
import { getDb, schema } from "@/lib/db";
import { isHttps } from "@/lib/auth";
import { ADMIN_STASH_COOKIE, type SessionData } from "@/lib/security/session";
import { VIEW_COOKIE } from "@/lib/security/college-view";

/**
 * "View as" plumbing. While an admin views as a user, the admin's own signed
 * session token waits in `ft_admin_sid` (HttpOnly) so Exit can restore it
 * without a fresh sign-in. It is only ever read back through `readSession`,
 * so a tampered value cannot become an admin session.
 */

// Defined next to the session code so lib/auth.ts can read the stash without importing this file (which imports lib/auth).
export { ADMIN_STASH_COOKIE };

export async function stashAdminCookie(res: NextResponse, token: string, expMs: number) {
  res.headers.append(
    "Set-Cookie",
    [
      `${ADMIN_STASH_COOKIE}=${token}`,
      "Path=/",
      "HttpOnly",
      ...((await isHttps()) ? ["Secure"] : []),
      "SameSite=Lax",
      `Expires=${new Date(expMs).toUTCString()}`,
    ].join("; "),
  );
}

export async function clearAdminStash(res: NextResponse) {
  res.headers.append(
    "Set-Cookie",
    [`${ADMIN_STASH_COOKIE}=`, "Path=/", "HttpOnly", ...((await isHttps()) ? ["Secure"] : []), "SameSite=Lax", "Max-Age=0"].join(
      "; ",
    ),
  );
}

/** The View-as college session in its own cookie (lib/security/college-view.ts), so the admin's ft_sid is never touched. */
export async function setCollegeViewCookie(res: NextResponse, token: string, expMs: number) {
  res.headers.append(
    "Set-Cookie",
    [`${VIEW_COOKIE}=${token}`, "Path=/", "HttpOnly", ...((await isHttps()) ? ["Secure"] : []), "SameSite=Lax", `Expires=${new Date(expMs).toUTCString()}`].join("; "),
  );
}

export async function clearCollegeViewCookie(res: NextResponse) {
  res.headers.append("Set-Cookie", [`${VIEW_COOKIE}=`, "Path=/", "HttpOnly", ...((await isHttps()) ? ["Secure"] : []), "SameSite=Lax", "Max-Age=0"].join("; "));
}

/** Restores the stashed admin session cookie verbatim. */
export async function restoreAdminCookie(res: NextResponse, token: string, expMs: number) {
  res.headers.append(
    "Set-Cookie",
    [
      `ft_sid=${token}`,
      "Path=/",
      "HttpOnly",
      ...((await isHttps()) ? ["Secure"] : []),
      "SameSite=Lax",
      `Expires=${new Date(expMs).toUTCString()}`,
    ].join("; "),
  );
}

/**
 * "View as" is super admin only. Read from the role, not the session cookie,
 * so a demoted super admin loses it within the permission cache window.
 */
export async function canViewAs(uid: string | undefined, sessionPermissions: readonly string[] | undefined): Promise<boolean> {
  if (!uid) return false;
  const fresh = await currentAdminPermissions(uid);
  const perms = fresh === undefined ? (sessionPermissions ?? []) : (fresh ?? []);
  return perms.includes("*");
}

/**
 * The admin-trail entry that closes a "View as" (the start entry is written by /api/admin/impersonate), shared by Stop and by
 * Sign out during a View-as session so a start is never left without its stop. A college session's uid is the college id: the
 * entry names it, as the start entry does (a failed name lookup leaves the id). Not strict: leaving must never fail because
 * the audit insert did. No-op for a session that is not a View-as.
 */
export async function recordImpersonateStop(session: Pick<SessionData, "uid" | "role" | "impersonator">): Promise<void> {
  if (!session.impersonator) return;
  const db = getDb();
  const isCollege = session.role === "college";
  const [college] = isCollege
    ? await db.select({ name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, session.uid)).limit(1).catch(() => [])
    : [];
  await recordAdminAudit(db, {
    adminId: session.impersonator.uid,
    action: "impersonate.stop",
    targetType: session.role,
    targetId: session.uid,
    ...(isCollege ? { meta: { collegeId: session.uid, ...(college ? { collegeName: college.name } : {}) } } : {}),
  });
}
