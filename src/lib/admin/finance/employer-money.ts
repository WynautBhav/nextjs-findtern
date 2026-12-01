import { consolidateInr, formatMoneyTotal, type Money } from "../billing/currency.ts";

/**
 * An employer money card: one ₹ figure (USD at the fixed ₹100 = $1, `consolidateInr`) with the real split underneath
 * ("₹12,000 + $450"). `split` is null when only one currency is involved, `approx` says the figure includes a conversion.
 */
export function employerMoneyCard(m: Money): { valueMinor: number; split: string | null; approx: boolean } {
  const { minor, approx } = consolidateInr(m);
  return { valueMinor: minor, split: m.usd !== 0 ? formatMoneyTotal(m, "split") : null, approx };
}
