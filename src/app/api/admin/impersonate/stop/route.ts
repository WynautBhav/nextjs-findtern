import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { withLogout } from "@/lib/auth";
import { ADMIN_STASH_COOKIE, clearAdminStash, restoreAdminCookie } from "@/lib/admin/impersonation";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { readSession } from "@/lib/security/session";

/** Exit "View as": restore the stashed admin session, or sign out. */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["intern", "employer", "college"], allowImpersonated: true });
  if (!guard.ok) return guard.response;
  if (!guard.session.impersonator) return NextResponse.json({ error: "Not viewing as anyone" }, { status: 400 });

  const stashed = (await cookies()).get(ADMIN_STASH_COOKIE)?.value;
  const admin = readSession(stashed);

  const db = getDb();
  const isCollege = guard.session.role === "college";
  // A college session's uid is the college id: name it in the entry, as the start entry does. A failed lookup leaves the id.
  const [college] = isCollege
    ? await db.select({ name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, guard.session.uid)).limit(1).catch(() => [])
    : [];

  // Not strict: leaving "view as" must never fail because the audit insert did.
  await recordAdminAudit(db, {
      adminId: guard.session.impersonator.uid,
      action: "impersonate.stop",
      targetType: guard.session.role,
      targetId: guard.session.uid,
      ...(isCollege ? { meta: { collegeId: guard.session.uid, ...(college ? { collegeName: college.name } : {}) } } : {}),
    });

  // The stash must be a live admin session for the same admin who started.
  if (!stashed || !admin || admin.role !== "admin" || admin.uid !== guard.session.impersonator.uid) {
    const res = NextResponse.json({ ok: true, redirect: "/admin/login" });
    await clearAdminStash(res);
    return withLogout(res);
  }

  // A college is viewed from the Colleges tab: Stop lands back there.
  const res = NextResponse.json({ ok: true, redirect: isCollege ? "/admin/colleges" : "/admin/dashboard" });
  await restoreAdminCookie(res, stashed, admin.exp);
  await clearAdminStash(res);
  return res;
}
