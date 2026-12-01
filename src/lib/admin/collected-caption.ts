import { formatMoneyTotal, type Money } from "./billing/currency.ts";

/** The dashboard tile's caption: the window, and when money went back, both parts of the net, rupees and dollars apart. Pure. */
export function collectedCaption(m: { collectedGrossWeek: Money; refundedWeek: Money }): string {
  if (m.refundedWeek.inr <= 0 && m.refundedWeek.usd <= 0) return "last 7 days, India time";
  const money = (x: Money) => formatMoneyTotal(x, "split");
  return `${money(m.collectedGrossWeek)} collected − ${money(m.refundedWeek)} refunded · last 7 days, India time`;
}
