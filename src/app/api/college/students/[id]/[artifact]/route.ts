import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { recordAdminAudit } from "@/lib/admin/audit";
import { aiInterviewLinks } from "@/lib/ai-interview-links";
import { requireCollegeRead } from "@/lib/college/guard";
import { auditCollegeView, studentForCollegeAdmin } from "@/lib/college/scope";
import { getDb, schema } from "@/lib/db";
import { canOpenArtifacts } from "@/lib/college/serialize";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

/**
 * Open a student's AI interview recording or report. The URL never appears in
 * the dashboard's HTML: the officer clicks through here, the view is written
 * to the audit log, then they are redirected. Students cannot reach this.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string; artifact: string }> }) {
  const g = await requireCollegeRead();
  if (!g.ok) return g.response;
  const { id, artifact } = await ctx.params;
  if (artifact !== "recording" && artifact !== "report") return NextResponse.json({ error: "Not found" }, { status: 404 });

  const student = await studentForCollegeAdmin(g.ctx, id);
  if (!student) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canOpenArtifacts(student.status)) return NextResponse.json({ error: "Verify this student first" }, { status: 403 });

  const [onboarding] = await getDb()
    .select({ extra: schema.internOnboarding.extraData })
    .from(schema.internOnboarding)
    .where(eq(schema.internOnboarding.userId, id))
    .orderBy(...latestOnboardingOrder(schema.internOnboarding))
    .limit(1);
  const extra = (onboarding?.extra as Record<string, unknown>) ?? {};
  const links = await aiInterviewLinks(id, extra);
  const asUrl = (v: unknown) => (typeof v === "string" && /^https?:\/\//i.test(v) ? v : null);
  const url =
    artifact === "recording"
      ? links.recordingLink ?? asUrl(extra.incruiterRecordingUrl)
      : links.feedbackLink ?? asUrl(extra.incruiterReportUrl);
  if (!url) return NextResponse.json({ error: `No ${artifact} yet` }, { status: 404 });

  if (g.ctx.session.impersonator) {
    // An admin viewing as the college writes nothing the college sees (its audit trail lists officers only): the open goes to the admin trail.
    await recordAdminAudit(getDb(), {
      adminId: g.ctx.session.impersonator.uid,
      action: "impersonate.college_artifact",
      targetType: "college",
      targetId: g.ctx.college.id,
      meta: { collegeId: g.ctx.college.id, collegeName: g.ctx.college.name, studentId: id, artifact },
    }, { strict: true });
  } else {
    await auditCollegeView(
      { collegeId: g.ctx.college.id, actorType: "college_admin", actorId: g.ctx.admin.id },
      artifact === "recording" ? "view_recording" : "view_report",
      id,
    );
  }
  return NextResponse.redirect(url, { status: 303, headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" } });
}
