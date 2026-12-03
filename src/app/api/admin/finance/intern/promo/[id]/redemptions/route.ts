import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { documentAccess } from "@/lib/admin/finance/documents";
import { loadPromoRedemptions } from "@/lib/admin/finance/intern-promo-load";
import { redemptionsDataSet } from "@/lib/admin/finance/intern-promo-redemptions";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

/**
 * Who used one intern promo code, as the DataSet the "Seats filled" pop-up renders. A read, so no CSRF; the admin session
 * and the money-read permission (the `/api/admin/finance` rule) are checked here, like the finance exports. Only codes
 * on the Intern list (appliesTo intern or both) answer; anything else is a 404.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (session?.role !== "admin") return NextResponse.json({ error: session ? "Your role doesn't allow this" : "Unauthenticated" }, { status: session ? 403 : 401 });
  const refused = documentAccess(session, new URL(req.url).pathname);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });

  const { id } = await params;
  const [promo] = await getDb()
    .select({ code: schema.promoCodes.code, usedCount: schema.promoCodes.usedCount })
    .from(schema.promoCodes)
    .where(and(eq(schema.promoCodes.id, id), inArray(schema.promoCodes.appliesTo, ["intern", "both"])))
    .limit(1);
  if (!promo) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(redemptionsDataSet(promo.code, await loadPromoRedemptions(id), promo.usedCount));
}
