import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { loadCandidateGuarantee } from "@/lib/admin/finance/candidates-load";
import { documentAccess } from "@/lib/admin/finance/documents";
import { GUARANTEE_CSV_COLUMNS, guaranteeScreen, parseGuaranteeFilters } from "@/lib/admin/finance/intern-guarantee";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

/**
 * CSV of Intern › Guaranteed internship: the rows of the status view on screen under the same search, with exactly the
 * columns the table shows. A read, so no CSRF; the admin session and the finance read permission are checked here, and the
 * export is audited (it carries names and emails: no audit row, no file).
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const filters = parseGuaranteeFilters(flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries())));
  const { rows } = guaranteeScreen((await loadCandidateGuarantee({ q: "" }, { offset: 0, perPage: Number.MAX_SAFE_INTEGER })).rows, filters);
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.intern_guarantee", targetType: "guarantee_refund", meta: { rows: rows.length, filters } }, { strict: true });
  } catch (err) {
    console.error("[admin/finance/intern/guarantee/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, GUARANTEE_CSV_COLUMNS), csvFilename("intern-guarantee-refunds"));
}
