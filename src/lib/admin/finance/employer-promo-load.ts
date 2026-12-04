import { and, count, desc, eq, inArray, isNotNull, isNull, or, type SQL } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import type { PromoRow } from "./employer-promo.ts";
import { buildEmployerPromoRows } from "./employer-promo-rows.ts";

/**
 * Which promo_codes rows are Employers codes: no college, and either made for a product (Findtern Pro codes are stored
 * applies_to 'subscription', the only audience checkout accepts for them) or open to employers (employer or both).
 */
export function employerCodeWhere(): SQL {
  const p = schema.promoCodes;
  return and(isNull(p.collegeId), or(isNotNull(p.product), inArray(p.appliesTo, ["employer", "both"])))!;
}

/**
 * Every employer promo code (see employerCodeWhere), newest first. Three queries: the codes, how often
 * each was really redeemed (promo_code_usages, never the cached used_count) and the employers a limited code is open to.
 */
export async function loadEmployerPromos(now: Date = new Date()): Promise<PromoRow[]> {
  const db = getDb();
  const p = schema.promoCodes;
  const promos = await db.select().from(p).where(employerCodeWhere()).orderBy(desc(p.createdAt));
  if (!promos.length) return [];
  const ids = promos.map((x) => x.id);
  const u = schema.promoCodeUsages;
  const P = schema.employerPayments;
  const [used, allowed, uses] = await Promise.all([
    db.select({ promoCodeId: u.promoCodeId, n: count() }).from(u).where(inArray(u.promoCodeId, ids)).groupBy(u.promoCodeId),
    db
      .select({ promoCodeId: schema.promoCodeEmployers.promoCodeId, employerId: schema.promoCodeEmployers.employerId, name: schema.employers.companyName })
      .from(schema.promoCodeEmployers)
      .innerJoin(schema.employers, eq(schema.employers.id, schema.promoCodeEmployers.employerId))
      .where(inArray(schema.promoCodeEmployers.promoCodeId, ids)),
    // Who used each code: the usage's subject is the employer (checkout records subjectId = employer id), and the order
    // it went on gives the currency of the discount.
    db
      .select({ promoCodeId: u.promoCodeId, employerId: u.userId, company: schema.employers.companyName, at: u.createdAt, discountMinor: u.discountAppliedMinor, currency: P.currency, orderId: u.orderId })
      .from(u)
      .leftJoin(schema.employers, eq(schema.employers.id, u.userId))
      .leftJoin(P, eq(P.orderId, u.orderId))
      .where(inArray(u.promoCodeId, ids)),
  ]);
  return buildEmployerPromoRows(promos, new Map(used.map((r) => [r.promoCodeId, Number(r.n)])), allowed, now, uses);
}
