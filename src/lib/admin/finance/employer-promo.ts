/**
 * Billing › Employers › Promo codes (owner sketches A and B, 4 Dec 2026): the shared contract between the admin API, the
 * list loader and the screens. Pure: no DB, no React. Owner answers: a code is for one product, and is either open to every
 * employer up to max uses, or limited to picked employers ("give both options").
 */

export const PROMO_PRODUCTS = ["hiring_fee", "stipend", "fulltime_conversion", "pro"] as const;
export type PromoProduct = (typeof PROMO_PRODUCTS)[number];
export const PROMO_PRODUCT_LABEL: Record<PromoProduct, string> = {
  hiring_fee: "Hiring fee",
  stipend: "Stipend",
  fulltime_conversion: "Full-time conversion",
  pro: "Findtern Pro",
};

export type PromoStatus = "active" | "inactive" | "expired";
export const PROMO_STATUS_LABEL: Record<PromoStatus, string> = { active: "Active", inactive: "Inactive", expired: "Expired" };

/** One row of the list (sketch A): name with a short description, type, status, uses, used, discount %, issued, expiry, action. */
export type PromoRow = {
  id: string;
  code: string;
  description: string | null;
  product: PromoProduct | null;
  status: PromoStatus;
  /** Max uses (sketch "Uses"); null = no cap. */
  maxUses: number | null;
  /** Times used, counted from real redemptions (promo_code_usages), never the cached used_count. */
  used: number;
  discountPercent: number;
  /** ISO. */
  issuedAt: string | null;
  /** ISO; the code works up to the end of this IST day. */
  expiresAt: string | null;
  /** Empty = open to every employer. */
  employers: { id: string; name: string }[];
  /** Every real use, newest first: which employer, when, the discount it gave and the order (owner, 4 Dec 2026: "Used" opens this list). */
  usedBy?: PromoUse[];
};

export type PromoUse = { employerId: string; company: string; at: string | null; discountMinor: number; currency: "INR" | "USD"; orderId: string | null };

/** The create / edit body (sketch B). Edit sends the same shape. */
export type PromoInput = {
  code: string;
  description: string;
  product: PromoProduct;
  discountPercent: number; // 1..100
  maxUses: number; // >= 1
  /** YYYY-MM-DD, in the future (IST). */
  expiresOn: string;
  /** Empty = open to every employer. */
  employerIds: string[];
};

/** Code names compare trimmed and case-insensitive; stored upper-case. */
export const normalizeCode = (code: string) => code.trim().toUpperCase();

/** Active / Inactive / Expired from the row: switched off wins, then past its expiry (IST day), else active. */
export function promoStatus(p: { isActive: boolean; validUntil: Date | string | null }, now: Date = new Date()): PromoStatus {
  if (!p.isActive) return "inactive";
  if (p.validUntil && new Date(p.validUntil).getTime() < now.getTime()) return "expired";
  return "active";
}
