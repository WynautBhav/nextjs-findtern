import { normalizeCode, PROMO_PRODUCTS, type PromoInput, type PromoProduct, type PromoRow } from "./employer-promo.ts";

/**
 * Pure helpers for the Employers › Promo codes screens (owner sketches A and B, 4 Dec 2026): the list's Active / Past
 * split, the "who can use it" line, and the pop-up's client-side checks. The server decides; these only save a round trip.
 */

export type PromoFormValues = {
  code: string;
  description: string;
  product: PromoProduct | "";
  /** Typed text, so a half-typed number is not lost. */
  discount: string;
  maxUses: string;
  expiresOn: string;
  /** "all" = every employer; "picked" = only the employers in `employerIds`. */
  audience: "all" | "picked";
  employerIds: string[];
};
export type PromoField = "code" | "product" | "discount" | "maxUses" | "expiresOn" | "employers";
export type PromoErrors = Partial<Record<PromoField, string>>;

export const emptyPromoForm = (): PromoFormValues => ({ code: "", description: "", product: "", discount: "", maxUses: "", expiresOn: "", audience: "all", employerIds: [] });

/** The Active list holds status active; the Past list holds inactive and expired. */
export function splitPromos(rows: readonly PromoRow[]): { active: PromoRow[]; past: PromoRow[] } {
  const active: PromoRow[] = [];
  const past: PromoRow[] = [];
  for (const r of rows) (r.status === "active" ? active : past).push(r);
  return { active, past };
}

/** "All employers", the employer's name when there is one, else "N employers". */
export function audienceLabel(employers: readonly { name: string }[]): string {
  if (employers.length === 0) return "All employers";
  return employers.length === 1 ? employers[0].name : `${employers.length} employers`;
}

/** The day after `today` (YYYY-MM-DD, IST), the earliest expiry a new code may have. */
export function nextDay(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

const isRealDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;

/**
 * Checks mirroring the server: code present, a product, discount a whole number 1 to 100, max uses a whole number of at
 * least 1, expiry a real future day. `keepDate` is an edited code's current expiry, which may stay as it is.
 */
export function validatePromoForm(v: PromoFormValues, today: string, keepDate?: string | null): PromoErrors {
  const e: PromoErrors = {};
  if (!normalizeCode(v.code)) e.code = "Enter a code name.";
  if (!PROMO_PRODUCTS.includes(v.product as PromoProduct)) e.product = "Choose what the code is for.";
  const discount = Number(v.discount);
  if (!v.discount.trim() || !Number.isInteger(discount) || discount < 1 || discount > 100) e.discount = "Enter a whole percent from 1 to 100.";
  const max = Number(v.maxUses);
  if (!v.maxUses.trim() || !Number.isInteger(max) || max < 1) e.maxUses = "Enter 1 or more uses.";
  if (!isRealDay(v.expiresOn)) e.expiresOn = "Pick an expiry date.";
  else if (v.expiresOn < nextDay(today) && v.expiresOn !== keepDate) e.expiresOn = "Expiry must be tomorrow or later.";
  if (v.audience === "picked" && v.employerIds.length === 0) e.employers = "Pick at least one employer, or choose All employers.";
  return e;
}

/** The request body. Call only after validatePromoForm returned no errors. */
export function toPromoInput(v: PromoFormValues): PromoInput {
  return {
    code: normalizeCode(v.code),
    description: v.description.trim(),
    product: v.product as PromoProduct,
    discountPercent: Number(v.discount),
    maxUses: Number(v.maxUses),
    expiresOn: v.expiresOn,
    employerIds: v.audience === "picked" ? [...new Set(v.employerIds)] : [],
  };
}

/** The IST day (YYYY-MM-DD) of an ISO instant; "" for none. */
export const istDay = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10) : "");

/** The pop-up's starting values for an existing code (Edit). */
export function formFromRow(r: PromoRow): PromoFormValues {
  return {
    code: r.code,
    description: r.description ?? "",
    product: r.product ?? "",
    discount: String(r.discountPercent),
    maxUses: r.maxUses == null ? "" : String(r.maxUses),
    expiresOn: istDay(r.expiresAt),
    audience: r.employers.length ? "picked" : "all",
    employerIds: r.employers.map((x) => x.id),
  };
}

/** Employers matching a typed search (name, case-insensitive), capped so a long list stays fast. */
export function filterEmployers<T extends { name: string }>(all: readonly T[], query: string, cap = 50): { shown: T[]; total: number } {
  const q = query.trim().toLowerCase();
  const hits = q ? all.filter((x) => x.name.toLowerCase().includes(q)) : [...all];
  return { shown: hits.slice(0, cap), total: hits.length };
}
