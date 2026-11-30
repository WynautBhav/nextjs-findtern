import { and, eq, ilike, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/** Candidate picker for the manual stipend form: name, email or ID. Admin only; at most 12 rows. */
export async function GET(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ candidates: [] });
  // Escape LIKE wildcards so "%" cannot match every student.
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const u = schema.users;
  const rows = await getDb()
    .select({ id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email })
    .from(u)
    .where(and(eq(u.role, "intern"), or(ilike(u.email, like), ilike(sql`${u.firstName} || ' ' || ${u.lastName}`, like), eq(u.id, q))))
    .limit(12);
  return NextResponse.json({ candidates: rows.map((r) => ({ id: r.id, name: `${r.firstName} ${r.lastName}`.trim(), email: r.email })) });
}
