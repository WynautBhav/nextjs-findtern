import { and, eq, ilike, ne, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { allows } from "@/lib/admin/permissions";
import { candidateEmailSchema, employerSearchSchema, escapeLike } from "@/lib/admin/payroll/validate";
import { realEmployers } from "@/lib/admin/scope";
import type { CandidateOption, EmployerOption } from "@/lib/admin/payroll/contract";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Create-modal lookups. Admin who can read billing (transactions:read; the live session role, not the login cookie).
 * Returns only the contract fields: never password, bank or document data. Not available while viewing as someone else.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (session.role !== "admin" || session.impersonator || !allows(session.permissions, ["transactions:read"])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const sp = new URL(req.url).searchParams;
  const db = getDb();

  if (sp.has("employer")) {
    const q = employerSearchSchema.safeParse(sp.get("employer"));
    if (!q.success) return NextResponse.json({ error: "Type 2 to 80 characters." }, { status: 400 });
    const like = `%${escapeLike(q.data)}%`;
    const E = schema.employers;
    const rows = await db
      .select({ id: E.id, companyName: E.companyName, email: E.companyEmail })
      .from(E)
      .where(and(realEmployers(), ne(E.id, "admin"), or(ilike(E.companyName, like), ilike(E.name, like), ilike(E.companyEmail, like))))
      .orderBy(E.companyName)
      .limit(8);
    return NextResponse.json({ employers: rows satisfies EmployerOption[] });
  }

  if (sp.has("candidateEmail")) {
    const email = candidateEmailSchema.safeParse(sp.get("candidateEmail"));
    if (!email.success) return NextResponse.json({ candidate: null });
    const U = schema.users;
    const [u] = await db
      .select({ id: U.id, firstName: U.firstName, lastName: U.lastName, email: U.email, countryCode: U.countryCode, phoneNumber: U.phoneNumber })
      .from(U)
      .where(and(sql`lower(${U.email}) = ${email.data}`, eq(U.role, "intern")))
      .limit(1);
    if (!u) return NextResponse.json({ candidate: null });
    const [doc] = await db
      .select({ photo: schema.internDocuments.profilePhotoName })
      .from(schema.internDocuments)
      .where(eq(schema.internDocuments.userId, u.id))
      .limit(1);
    const candidate: CandidateOption = {
      id: u.id,
      name: `${u.firstName} ${u.lastName}`.trim(),
      email: u.email,
      phone: u.phoneNumber ? `${u.countryCode} ${u.phoneNumber}`.trim() : null,
      photoUrl: doc?.photo ? `/api/intern/avatar?id=${encodeURIComponent(u.id)}` : null,
    };
    return NextResponse.json({ candidate });
  }

  return NextResponse.json({ error: "Pass ?employer= or ?candidateEmail=" }, { status: 400 });
}
