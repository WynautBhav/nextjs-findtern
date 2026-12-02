import { NextResponse } from "next/server";

import { csvFilename, csvResponse, toCsv } from "@/lib/admin/csv";
import { documentAccess } from "@/lib/admin/finance/documents";
import { PROMO_CSV_COLUMNS, parsePromoFilters, promoView } from "@/lib/admin/finance/intern-promo";
import { loadInternPromos } from "@/lib/admin/finance/intern-promo-load";
import { flattenParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";

/**
 * CSV of the Intern › Promo codes list: the rows of the view on screen (Active or Past) under the same search and filters,
 * with exactly the columns the table shows. A read, so no CSRF; the admin session and the finance read permission are
 * checked here, the same guard as the other finance exports.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const filters = parsePromoFilters(flattenParams(Object.fromEntries(new URL(req.url).searchParams.entries())));
  const { rows } = await loadInternPromos();
  return csvResponse(toCsv(promoView(rows, filters).rows, PROMO_CSV_COLUMNS), csvFilename(`intern-promo-codes-${filters.view}`));
}
