import { and, eq, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { applyRatings, RATINGS_TEMPLATE, RATINGS_TEMPLATE_ROWS, readRatingsRows, readRatingsSheet, type RatingsRow } from "@/lib/admin/ratings";
import { buildXlsx, isXlsx, readXlsxRows, XLSX_MIME } from "@/lib/xlsx";
import { afterRatingsSaved } from "@/lib/admin/score-live";
import { getDb, schema } from "@/lib/db";
import { isInternPaid } from "@/lib/payments";
import { requireMutation } from "@/lib/guards-mutation";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

/** The sheet template (legacy column names): Excel by default, `?format=csv` for CSV. */
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("format") !== "csv") {
    return new Response(new Uint8Array(buildXlsx("ratings", RATINGS_TEMPLATE_ROWS)), {
      headers: {
        "content-type": XLSX_MIME,
        "content-disposition": 'attachment; filename="ratings-template.xlsx"',
      },
    });
  }
  return new Response(RATINGS_TEMPLATE, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="ratings-template.csv"',
    },
  });
}

/** Bulk AI-interview ratings from an .xlsx or CSV sheet, matched by intern email. */
export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > 5_000_000) return NextResponse.json({ error: "Sheet too large" }, { status: 413 });

  let rows: RatingsRow[];
  if (isXlsx(bytes)) {
    try {
      rows = readRatingsRows(readXlsxRows(bytes));
    } catch {
      return NextResponse.json({ error: "Could not read that Excel file. Save it as .xlsx or CSV and try again." }, { status: 400 });
    }
  } else {
    rows = readRatingsSheet(new TextDecoder().decode(bytes));
  }
  const db = getDb();
  const emails = rows.filter((r) => !r.error).map((r) => r.email);
  const users = emails.length
    ? await db
        .select({ id: schema.users.id, email: schema.users.email })
        .from(schema.users)
        .where(and(eq(schema.users.role, "intern"), inArray(sql<string>`lower(${schema.users.email})`, emails)))
    : [];
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));

  let updated = 0;
  const failures: { row: number; email: string; reason: string }[] = [];
  for (const r of rows) {
    if (r.error) {
      failures.push({ row: r.row, email: r.email, reason: r.error });
      continue;
    }
    const uid = byEmail.get(r.email);
    if (!uid) {
      failures.push({ row: r.row, email: r.email, reason: "User not found" });
      continue;
    }
    if (!(await isInternPaid(uid))) {
      failures.push({ row: r.row, email: r.email, reason: "Activation fee not paid, so this candidate can't be scored yet" });
      continue;
    }
    // Read and write under a row lock, so a concurrent bonus grant or webhook cannot be overwritten.
    const { prevExtra, nextExtra } = await db.transaction(async (tx) => {
      const [onb] = await tx
        .select()
        .from(schema.internOnboarding)
        .where(eq(schema.internOnboarding.userId, uid))
        .orderBy(...latestOnboardingOrder(schema.internOnboarding))
        .limit(1)
        .for("update");
      const prev = (onb?.extraData as Record<string, unknown>) ?? {};
      const next = applyRatings(prev, r.updates, r.score);
      if (onb) {
        await tx.update(schema.internOnboarding).set({ extraData: next }).where(eq(schema.internOnboarding.id, onb.id));
      } else {
        // Legacy created the onboarding row when it was missing (routes.ts
        // bulk ratings upload: userId + extraData only), so a scored intern who
        // never opened onboarding still gets their ratings (ADP-06).
        await tx.insert(schema.internOnboarding).values({ userId: uid, extraData: next });
      }
      return { prevExtra: prev, nextExtra: next };
    });
    await afterRatingsSaved(uid, prevExtra, nextExtra);
    updated++;
  }
  await recordAdminAudit(db, { adminId: guard.session.uid, action: "intern.ratings_import", targetType: "intern", targetId: null, meta: { rows: rows.length, updated, failed: failures.length } });
  return NextResponse.json({ updated, failures });
}
