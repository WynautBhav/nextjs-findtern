import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import type { PromoRow } from "./employer-promo.ts";
import { buildEmployerPromoRows } from "./employer-promo-rows.ts";

/**
 * Every employer promo code (applies to employers or both, no college), newest first. Three queries: the codes, how often
 * each was really redeemed (promo_code_usages, never the cached used_count) and the employers a limited code is open to.
 */
export async function loadEmployerPromos(now: Date = new Date()): Promise<PromoRow[]> {
  const db = getDb();
  const p = schema.promoCodes;
  const promos = await db.select().from(p).where(and(inArray(p.appliesTo, ["employer", "both"]), isNull(p.collegeId))).orderBy(desc(p.createdAt));
  if (!promos.length) return [];
  const ids = promos.map((x) => x.id);
  const u = schema.promoCodeUsages;
  const [used, allowed] = await Promise.all([
    db.select({ promoCodeId: u.promoCodeId, n: count() }).from(u).where(inArray(u.promoCodeId, ids)).groupBy(u.promoCodeId),
    db
      .select({ promoCodeId: schema.promoCodeEmployers.promoCodeId, employerId: schema.promoCodeEmployers.employerId, name: schema.employers.companyName })
      .from(schema.promoCodeEmployers)
      .innerJoin(schema.employers, eq(schema.employers.id, schema.promoCodeEmployers.employerId))
      .where(inArray(schema.promoCodeEmployers.promoCodeId, ids)),
  ]);
  return buildEmployerPromoRows(promos, new Map(used.map((r) => [r.promoCodeId, Number(r.n)])), allowed, now);
}
