import { INR_PER_USD } from "../../currency.ts";
import { formatMoney } from "../../format.ts";

/**
 * Billing money. USD and INR are never added raw: a `Money` keeps one minor-unit total per currency, and the
 * "All payments (INR)" view converts at the one fixed business rate, 1 USD = ₹100 (`INR_PER_USD`, lib/currency.ts, no
 * FX fetch). Anything converted, or any total with a USD part, is labelled "(approx.)". Pure: no DB, no React.
 */
export { INR_PER_USD };

/** Minor units (paise / cents) per currency. */
export type Money = { inr: number; usd: number };

export const NO_MONEY: Money = { inr: 0, usd: 0 };

const isUsd = (currency: string | null | undefined) => String(currency ?? "INR").toUpperCase() === "USD";

/** `m` plus one amount in its own currency. Returns a new value. */
export function addMoney(m: Money, amountMinor: number | null | undefined, currency: string | null | undefined): Money {
  const n = Number(amountMinor ?? 0);
  if (!Number.isFinite(n) || n === 0) return m;
  return isUsd(currency) ? { inr: m.inr, usd: m.usd + n } : { inr: m.inr + n, usd: m.usd };
}

export const sumMoney = (a: Money, b: Money): Money => ({ inr: a.inr + b.inr, usd: a.usd + b.usd });

/** Everything in INR minor units at the fixed rate, and whether any of it was converted (so it must say approx.). */
export function consolidateInr(m: Money): { minor: number; approx: boolean } {
  return { minor: m.inr + Math.round(m.usd * INR_PER_USD), approx: m.usd !== 0 };
}

const APPROX = " (approx.)";
const fmt = (minor: number, currency: "INR" | "USD") => formatMoney(minor, currency, { zeroLabel: false });

/** One amount, in its own currency, or in INR with "(approx.)" when it is USD and `inr` is on. */
export function formatAmount(amountMinor: number, currency: string | null | undefined, inr: boolean): string {
  if (!isUsd(currency)) return fmt(amountMinor, "INR");
  return inr ? fmt(Math.round(amountMinor * INR_PER_USD), "INR") + APPROX : fmt(amountMinor, "USD");
}

/** A total: "₹1,20,000 + $450" split by currency, or one INR figure ("(approx.)" if any USD went into it). */
export function formatMoneyTotal(m: Money, inr: boolean): string {
  if (inr) {
    const c = consolidateInr(m);
    return fmt(c.minor, "INR") + (c.approx ? APPROX : "");
  }
  if (m.usd === 0) return fmt(m.inr, "INR");
  if (m.inr === 0) return fmt(m.usd, "USD");
  return `${fmt(m.inr, "INR")} + ${fmt(m.usd, "USD")}`;
}
