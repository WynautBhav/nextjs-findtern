import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { nudgeEmail } from "@/lib/admin/master-data-pure";
import { realEmployers } from "@/lib/admin/scope";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { employerNames, internFirstName, notifyDetailed } from "@/lib/notify";
import { linkTo } from "@/lib/origin";

/**
 * One nudge to one student or employer from Master data: the in-app notification and its email, through notify (type
 * "nudge", the source of Master data's Findtern nudge count). Only an active real account; the permission rule
 * ("/api/admin/nudge": notifications:write) is checked by requireMutation. Says what happened to each channel.
 */

const bodySchema = z
  .object({
    target: z.enum(["student", "employer"]),
    id: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(4000),
  })
  .strict();

/** null = no such record; false = it exists but is switched off. */
async function activeAccount(target: "student" | "employer", id: string): Promise<boolean | null> {
  const db = getDb();
  if (target === "student") {
    const [u] = await db.select({ on: schema.users.isActive }).from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.role, "intern"))).limit(1);
    return u ? u.on === true : null;
  }
  const [e] = await db.select({ on: schema.employers.isActive }).from(schema.employers).where(and(eq(schema.employers.id, id), realEmployers())).limit(1);
  return e ? e.on === true : null;
}

export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the nudge a title (up to 200 characters) and a message (up to 4,000)." }, { status: 400 });
  const { target, id, title, message } = parsed.data;

  const active = await activeAccount(target, id);
  if (active === null) return NextResponse.json({ error: "That record no longer exists." }, { status: 404 });
  if (!active) return NextResponse.json({ error: "Not sent: this account is switched off." }, { status: 409 });

  const isStudent = target === "student";
  const name = isStudent ? await internFirstName(id) : (await employerNames(id)).contact;
  const result = await notifyDetailed({
    to: { type: isStudent ? "intern" : "employer", id },
    type: "nudge",
    title,
    message,
    // A repeat within the same minute (double click, two tabs) is a no-op for the bell and the email (notify's dedupe index).
    dedupeKey: `admin-nudge:${target}:${id}:${Math.floor(Date.now() / 60_000)}`,
    email: nudgeEmail({ name, title, message, url: linkTo(isStudent ? "/intern/dashboard" : "/employer/dashboard") }),
  });
  if (!result.inApp) return NextResponse.json({ error: "Already nudged a moment ago. Nothing new was sent." }, { status: 409 });
  await recordAdminAudit(getDb(), {
    adminId: guard.session.uid,
    action: "notification.send",
    targetType: isStudent ? "intern" : "employer",
    targetId: id,
    meta: { title, type: "nudge", source: "master-data", ...result },
  });
  return NextResponse.json({ ok: result.inApp, ...result });
}
