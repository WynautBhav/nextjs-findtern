import { PROMO_PRODUCTS, promoStatus, type PromoProduct, type PromoRow, type PromoUse } from "./employer-promo.ts";

/** The promo_codes columns a list row is built from. */
export type PromoSource = {
  id: string;
  code: string;
  description: string | null;
  product: string | null;
  discountType: string;
  discountValue: number;
  maxUsages: number | null;
  isActive: boolean;
  createdAt: Date | null;
  validFrom: Date | null;
  validUntil: Date | null;
};

/** One allow-list entry: an employer a limited code is open to. */
export type PromoAllowed = { promoCodeId: string; employerId: string; name: string | null };

const isProduct = (p: string | null): p is PromoProduct => (PROMO_PRODUCTS as readonly string[]).includes(p ?? "");

/** A percentage code reads as its value; a full waiver as 100; a legacy fixed-amount code has no percent (0). */
const percentOf = (p: Pick<PromoSource, "discountType" | "discountValue">) => (p.discountType === "percentage" ? p.discountValue : p.discountType === "full_waiver" ? 100 : 0);

/**
 * The Employers promo list, newest first. `usedCounts` is promo_code_usages counted per code (the real redemptions);
 * the cached `used_count` column is never read. A code with no allow-list rows is open to every employer.
 */
/** One promo_code_usages row joined to its employer (and the order's currency when known). */
export type PromoUseSource = { promoCodeId: string; employerId: string; company: string | null; at: Date | null; discountMinor: number; currency: string | null; orderId: string | null };

export function buildEmployerPromoRows(promos: readonly PromoSource[], usedCounts: ReadonlyMap<string, number>, allowed: readonly PromoAllowed[], now: Date = new Date(), uses: readonly PromoUseSource[] = []): PromoRow[] {
  const usesOf = new Map<string, PromoUse[]>();
  for (const u of uses) {
    usesOf.set(u.promoCodeId, [
      ...(usesOf.get(u.promoCodeId) ?? []),
      { employerId: u.employerId, company: u.company?.trim() || "Unknown employer", at: u.at?.toISOString() ?? null, discountMinor: Math.max(0, u.discountMinor), currency: String(u.currency ?? "INR").toUpperCase() === "USD" ? "USD" : "INR", orderId: u.orderId },
    ]);
  }
  const byCode = new Map<string, { id: string; name: string }[]>();
  for (const a of allowed) byCode.set(a.promoCodeId, [...(byCode.get(a.promoCodeId) ?? []), { id: a.employerId, name: a.name?.trim() || "Unnamed company" }]);
  return [...promos]
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0) || a.code.localeCompare(b.code))
    .map((p) => ({
      id: p.id,
      code: p.code,
      description: p.description,
      product: isProduct(p.product) ? p.product : null,
      status: promoStatus({ isActive: p.isActive, validUntil: p.validUntil }, now),
      maxUses: p.maxUsages,
      used: usedCounts.get(p.id) ?? 0,
      discountPercent: percentOf(p),
      issuedAt: (p.validFrom ?? p.createdAt)?.toISOString() ?? null,
      expiresAt: p.validUntil?.toISOString() ?? null,
      employers: (byCode.get(p.id) ?? []).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      usedBy: (usesOf.get(p.id) ?? []).sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")) || a.company.localeCompare(b.company)),
    }));
}
