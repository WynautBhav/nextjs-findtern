import { and, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import { hiredWhere } from "@/lib/admin/scope";
import { phoneText } from "@/lib/admin/contacts";
import { payrollHireProblem } from "@/lib/admin/billing/stipend";
import { parseOffer } from "@/lib/offer";

/**
 * Candidate picker for the manual payment form: name, email or ID. Admin only; at most 12 rows.
 * `?internshipsFor=<candidate id>` lists that candidate's hired internships that have no completion bonus row yet (for Kind = Completion bonus).
 * `?payrollOffersFor=<candidate id>` lists their hired payroll full-time offers (the only ones a salary payment can be recorded against).
 */
export async function GET(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const sp = new URL(req.url).searchParams;
  const forIntern = (sp.get("internshipsFor") ?? "").trim().slice(0, 64);
  if (forIntern) {
    const p = schema.proposals;
    const rows = await getDb()
      .select({ id: p.id, company: schema.employers.companyName, project: schema.projects.projectName, completedAt: p.completionBonusAt })
      .from(p)
      .leftJoin(schema.employers, eq(schema.employers.id, p.employerId))
      .leftJoin(schema.projects, eq(schema.projects.id, p.projectId))
      .leftJoin(schema.internPayouts, and(eq(schema.internPayouts.bonusProposalId, p.id), eq(schema.internPayouts.kind, "completion_bonus")))
      .where(and(eq(p.internId, forIntern), hiredWhere("proposals"), isNull(schema.internPayouts.id)))
      .limit(20);
    return NextResponse.json({ internships: rows.map((r) => ({ id: r.id, label: [r.company, r.project].filter(Boolean).join(" · ") || r.id, completed: Boolean(r.completedAt) })) });
  }
  const forPayroll = (sp.get("payrollOffersFor") ?? "").trim().slice(0, 64);
  if (forPayroll) {
    const p = schema.proposals;
    const rows = await getDb()
      .select({ id: p.id, status: p.status, hiredAt: p.hiredAt, offerDetails: p.offerDetails, currency: p.currency, company: schema.employers.companyName, project: schema.projects.projectName })
      .from(p)
      .leftJoin(schema.employers, eq(schema.employers.id, p.employerId))
      .leftJoin(schema.projects, eq(schema.projects.id, p.projectId))
      .where(and(eq(p.internId, forPayroll), hiredWhere("proposals")))
      .limit(50);
    // The same check the POST makes, so the list only holds offers the save will accept.
    const offers = rows.filter((r) => payrollHireProblem(r) === null);
    return NextResponse.json({ internships: offers.map((r) => ({ id: r.id, label: [r.company, parseOffer(r.offerDetails, r.currency).roleTitle || r.project].filter(Boolean).join(" · ") || r.id })) });
  }
  const q = (sp.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ candidates: [] });
  // Escape LIKE wildcards so "%" cannot match every student.
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const u = schema.users;
  const rows = await getDb()
    .select({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, countryCode: u.countryCode, phoneNumber: u.phoneNumber })
    .from(u)
    .where(and(eq(u.role, "intern"), or(ilike(u.email, like), ilike(sql`${u.firstName} || ' ' || ${u.lastName}`, like), eq(u.id, q))))
    .limit(12);
  return NextResponse.json({ candidates: rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), email: r.email, phone: phoneText(r.countryCode, r.phoneNumber) })) });
}
