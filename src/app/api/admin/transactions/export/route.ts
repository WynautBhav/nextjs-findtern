import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { csvFilename, csvResponse } from "@/lib/admin/csv";
import { flattenParams } from "@/lib/admin/params";
import { allows } from "@/lib/admin/permissions";
import { loadTransactions } from "@/lib/admin/transactions/load";
import { parseTxFilters, parseView, txCsv } from "@/lib/admin/transactions/model";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

/**
 * CSV of the Transactions list for one tab and the filters on screen (`?view=` plus the page's own params, read by
 * the same `parseView` / `parseTxFilters` as the page, so the file is the population shown). A read: no CSRF token,
 * so the CSV button is a plain link. Fail closed like the other admin exports: no audit row, no file.
 * Capped at 10,000 rows; past that the file would stop being something a person can reconcile.
 */
const MAX_ROWS = 10_000;

export async function GET(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!allows(session.permissions, ["transactions:read"])) {
    return new NextResponse("Your role doesn't include this export. Ask a super admin for access.", { status: 403 });
  }

  const params = flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries()));
  const view = parseView(params);
  const { rows, total } = await loadTransactions(view, parseTxFilters(params), { limit: MAX_ROWS, offset: 0 });
  if (total > MAX_ROWS) return new NextResponse("More than 10,000 transactions match; narrow the filters.", { status: 400 });

  try {
    await recordAdminAudit(
      getDb(),
      { adminId: session.uid, action: "export.payments", targetType: "transactions", targetId: null, meta: { ledger: "transactions", view, rows: rows.length, filters: params } },
      { strict: true },
    );
  } catch (err) {
    console.error("[admin/transactions/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }

  return csvResponse(txCsv(rows), csvFilename(view === "all" ? "transactions" : `transactions-${view}`));
}
