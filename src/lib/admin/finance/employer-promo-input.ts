import { z } from "zod";

import { PROMO_PRODUCTS, type PromoInput } from "./employer-promo.ts";

/** A real calendar day (2026-02-30 and 9999-99-99 are not); never throws. */
const realDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

/**
 * The create / edit body for an employer promo code (sketch B), shared by both routes. `.strict()`: a field the pop-up does
 * not send (usedCount, isActive, collegeId, appliesTo, id, ...) is refused, never silently stored.
 */
export const promoInputSchema = z
  .object({
    code: z.string().trim().min(3, "Code must be 3 to 32 characters").max(32, "Code must be 3 to 32 characters").regex(/^[A-Za-z0-9_-]+$/, "Code can use letters, numbers, - and _ only"),
    description: z.string().trim().min(1, "Add a short description").max(120, "Description is 120 characters at most"),
    product: z.enum(PROMO_PRODUCTS),
    discountPercent: z.number().int("Discount must be a whole number").min(1, "Discount is 1 to 100%").max(100, "Discount is 1 to 100%"),
    maxUses: z.number().int("Max uses must be a whole number").min(1, "Max uses must be at least 1").max(100_000, "Max uses is 100000 at most"),
    expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick an expiry date").refine((d) => realDay(d), "Pick a real date"),
    employerIds: z.array(z.string().trim().min(1).max(64)).max(500, "Pick 500 employers at most"),
  })
  .strict() satisfies z.ZodType<PromoInput>;

const IST_OFFSET_MS = 330 * 60_000;

/** Today's date in India, YYYY-MM-DD. */
export const istToday = (now: Date = new Date()) => new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** The code works up to the end of its expiry day in India: 23:59:59.999 IST, i.e. 18:29:59.999Z. */
export const endOfIstDay = (expiresOn: string) => new Date(`${expiresOn}T23:59:59.999+05:30`);

/** The expiry must be a day after today (IST); an unchanged expiry on an edit is left alone. */
export function promoExpiryDayProblem(expiresOn: string, now: Date = new Date(), existing: Date | null = null): string | null {
  if (existing && endOfIstDay(expiresOn).getTime() === existing.getTime()) return null;
  return expiresOn > istToday(now) ? null : "The expiry date must be after today.";
}
