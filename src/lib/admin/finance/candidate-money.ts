import { INR_PER_USD } from "../../currency.ts";
import { toInrMinor } from "../money.ts";

/**
 * Candidate and intern money is 100% INR (owner rule, 1 Dec 2026): anything stored in USD is read as rupees at the one
 * business rate (INR_PER_USD, ₹100 = $1) in the DATA layer, so no screen or CSV on the candidate side ever sees a dollar.
 * Employers keep both currencies (billing/currency.ts `Money`). Pure: no DB, no React.
 */
export const candidateInrMinor = (amountMinor: number | null | undefined, currency: string | null | undefined): number => Math.round(toInrMinor(amountMinor, currency));

/** One rupee total over rows that may be stored in either currency. */
export const candidateInrTotal = (rows: Iterable<{ amountMinor: number | null | undefined; currency: string | null | undefined }>): number => {
  let n = 0;
  for (const r of rows) n += candidateInrMinor(r.amountMinor, r.currency);
  return n;
};

/** The reverse, for money that must go back through a gateway in the payment's own currency (a refund of a USD payment). */
export const gatewayMinor = (inrMinor: number, currency: string | null | undefined): number =>
  String(currency ?? "INR").toUpperCase() === "USD" ? Math.round(inrMinor / INR_PER_USD) : inrMinor;

/** A stored payment or payout row as the candidate side sees it: amount in ₹, currency "INR". */
export const inrRow = <T extends { amountMinor: number; currency: string | null }>(r: T): T => ({ ...r, amountMinor: candidateInrMinor(r.amountMinor, r.currency), currency: "INR" });
