import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { isHttps, withSession } from "@/lib/auth";
import { canViewAs, setCollegeViewCookie, stashAdminCookie } from "@/lib/admin/impersonation";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { createSession, readSession } from "@/lib/security/session";

const bodySchema = z.object({
  targetType: z.enum(["intern", "employer", "college"]),
  targetId: z.string().min(1),
});

/**
 * Start "View as": the admin's browser gets a read-only session as the
 * target user (full names and contacts unmasked), and the admin's own
 * session is stashed for Exit. Every start is written to the audit log.
 *
 * A college is viewed from its id alone: the session's uid is the college id (no officer login is needed) and the
 * admin sees exactly what the college sees, no more (scope.ts getCollegeContext).
 */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  // Super admins only (the proxy also has no rule for this path, which means
  // the same thing there); checked here too so the route stands on its own.
  if (!(await canViewAs(guard.session.uid, guard.session.permissions))) {
    return NextResponse.json({ error: "Only super admins can view as a user" }, { status: 403 });
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { targetType, targetId } = parsed.data;

  const db = getDb();
  let email: string | null = null;
  let collegeName: string | null = null;
  if (targetType === "college") {
    const [c] = await db.select({ name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, targetId)).limit(1);
    if (!c) return NextResponse.json({ error: "College not found" }, { status: 404 });
    collegeName = c.name;
    // The session's email is the college's first active officer login when there is one, so the account chip reads as the college's.
    const [o] = await db
      .select({ email: schema.collegeAdmins.email })
      .from(schema.collegeAdmins)
      .where(and(eq(schema.collegeAdmins.collegeId, targetId), eq(schema.collegeAdmins.isActive, true)))
      .orderBy(schema.collegeAdmins.createdAt)
      .limit(1);
    email = o?.email ?? "";
  } else if (targetType === "intern") {
    const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, targetId)).limit(1);
    email = u?.email ?? null;
  } else {
    const [e] = await db
      .select({ email: schema.employers.companyEmail })
      .from(schema.employers)
      .where(eq(schema.employers.id, targetId))
      .limit(1);
    email = e?.email ?? null;
  }
  if (email === null || (email === "" && targetType !== "college")) return NextResponse.json({ error: "User not found" }, { status: 404 });

  const adminToken = (await cookies()).get("ft_sid")?.value;
  const adminSession = readSession(adminToken);
  if (!adminToken || !adminSession) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  await recordAdminAudit(db, {
    adminId: guard.session.uid,
    action: "impersonate.start",
    targetType,
    targetId,
    meta: { adminEmail: guard.session.email, targetEmail: email, ...(collegeName !== null ? { collegeId: targetId, collegeName } : {}) },
  }, { strict: true });

  // A college opens in its own tab on its own cookie: the admin stays signed in here (lib/security/college-view.ts).
  if (targetType === "college") {
    const view = createSession({ uid: targetId, role: "college", email, impersonator: { uid: guard.session.uid, email: guard.session.email }, secure: await isHttps() });
    const res = NextResponse.json({ ok: true, redirect: "/college", newTab: true });
    await setCollegeViewCookie(res, view.cookie.split(";")[0].slice("ft_sid=".length), view.data.exp);
    return res;
  }

  const res = NextResponse.json({
    ok: true,
    redirect: targetType === "intern" ? "/intern/dashboard" : "/employer/dashboard",
  });
  await stashAdminCookie(res, adminToken, adminSession.exp);
  return withSession(res, {
    uid: targetId,
    role: targetType,
    email,
    impersonator: { uid: guard.session.uid, email: guard.session.email },
  });
}
