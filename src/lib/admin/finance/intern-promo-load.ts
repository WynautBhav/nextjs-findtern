import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import type { PromoCode } from "@/lib/db/schema";
import { buildPromoRows, type InternPromoRow, type PromoUsage } from "./intern-promo";

/**
 * Every intern promo code (appliesTo intern or both), newest first, with what each has given: one query for the codes, one
 * for their redemptions by interns (a company that used a "both" code is not a student, so employers are left out).
 * shortcut: filters run in memory over all codes and redemptions, like the other Intern lists; move them into SQL past a few tens of thousands of redemptions.
 */
export async function loadInternPromos(now: Date = new Date()): Promise<{ promos: PromoCode[]; rows: InternPromoRow[] }> {
  const db = getDb();
  const promos = await db.select().from(schema.promoCodes).where(inArray(schema.promoCodes.appliesTo, ["intern", "both"])).orderBy(desc(schema.promoCodes.createdAt));
  const u = schema.promoCodeUsages;
  const usages: PromoUsage[] = promos.length
    ? await db
        .select({ promoCodeId: u.promoCodeId, userId: u.userId, discountMinor: u.discountAppliedMinor })
        .from(u)
        .leftJoin(schema.employers, eq(schema.employers.id, u.userId))
        .where(and(isNull(schema.employers.id), inArray(u.promoCodeId, promos.map((p) => p.id))))
    : [];
  return { promos, rows: buildPromoRows(promos, usages, now) };
}
