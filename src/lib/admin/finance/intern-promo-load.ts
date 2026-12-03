import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { phoneText } from "@/lib/admin/contacts";
import type { PromoCode } from "@/lib/db/schema";
import { buildPromoRows, type InternPromoRow, type PromoUsage } from "./intern-promo";
import type { PromoRedemption } from "./intern-promo-redemptions";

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

/** The colleges the "Create promo code for Colleges" picker offers, with the code each already has (one code per college). */
export async function loadCollegeChoices(): Promise<{ id: string; name: string; city: string | null; code: string | null }[]> {
  const db = getDb();
  return db
    .select({ id: schema.colleges.id, name: schema.colleges.name, city: schema.colleges.city, code: schema.promoCodes.code })
    .from(schema.colleges)
    .leftJoin(schema.promoCodes, eq(schema.promoCodes.collegeId, schema.colleges.id))
    .where(eq(schema.colleges.isActive, true))
    .orderBy(asc(schema.colleges.name))
    .limit(2000);
}

/**
 * Everyone who redeemed one intern code, newest first: name, email, college, date, the payment's status and the discount.
 * A student's college is their current membership; a company that used a "both" code shows its company name.
 */
export async function loadPromoRedemptions(promoId: string): Promise<PromoRedemption[]> {
  const u = schema.promoCodeUsages;
  const rows = await getDb()
    .select({
      id: u.id,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      email: schema.users.email,
      cc: schema.users.countryCode,
      phone: schema.users.phoneNumber,
      companyName: schema.employers.companyName,
      companyEmail: schema.employers.companyEmail,
      companyCc: schema.employers.countryCode,
      companyPhone: schema.employers.phoneNumber,
      college: schema.colleges.name,
      redeemedAt: u.createdAt,
      internStatus: schema.internPayments.status,
      employerStatus: schema.employerPayments.status,
      employerCurrency: schema.employerPayments.currency,
      discountMinor: u.discountAppliedMinor,
    })
    .from(u)
    .leftJoin(schema.users, eq(schema.users.id, u.userId))
    .leftJoin(schema.employers, eq(schema.employers.id, u.userId))
    .leftJoin(schema.collegeMemberships, and(eq(schema.collegeMemberships.userId, u.userId), isNull(schema.collegeMemberships.leftAt)))
    .leftJoin(schema.colleges, eq(schema.colleges.id, schema.collegeMemberships.collegeId))
    .leftJoin(schema.internPayments, eq(schema.internPayments.orderId, u.orderId))
    .leftJoin(schema.employerPayments, eq(schema.employerPayments.orderId, u.orderId))
    .where(eq(u.promoCodeId, promoId))
    .orderBy(desc(u.createdAt))
    .limit(5000);
  return rows.map((r) => ({
    id: r.id,
    who: r.companyName ?? ([r.firstName, r.lastName].filter(Boolean).join(" ") || null),
    email: r.companyName ? r.companyEmail : r.email,
    phone: r.companyName ? phoneText(r.companyCc, r.companyPhone) : phoneText(r.cc, r.phone),
    college: r.college,
    redeemedAt: r.redeemedAt,
    paymentStatus: r.internStatus ?? r.employerStatus,
    discountMinor: r.discountMinor,
    currency: r.employerCurrency === "USD" ? "USD" : "INR",
  }));
}
