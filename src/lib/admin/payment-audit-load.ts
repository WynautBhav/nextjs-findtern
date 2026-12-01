import { inArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { promoTermsFromRow, type PromoTerms } from "@/lib/admin/payment-audit";

/** The promo rows behind these codes (kind, value, college), keyed by lower-case code; a code that no longer exists is absent. One query. */
export async function loadPromoTerms(codes: readonly (string | null | undefined)[]): Promise<Map<string, PromoTerms>> {
  const wanted = [...new Set(codes.map((c) => c?.trim().toLowerCase()).filter((c): c is string => Boolean(c)))];
  if (wanted.length === 0) return new Map();
  const rows = await getDb()
    .select({ code: schema.promoCodes.code, discountType: schema.promoCodes.discountType, discountValue: schema.promoCodes.discountValue, collegeId: schema.promoCodes.collegeId })
    .from(schema.promoCodes)
    .where(inArray(sql`lower(${schema.promoCodes.code})`, wanted));
  return new Map(rows.map((r) => [r.code.toLowerCase(), promoTermsFromRow(r)]));
}
