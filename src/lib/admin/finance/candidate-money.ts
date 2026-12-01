import { INR_PER_USD } from "../../currency.ts";

/** Candidates are ₹ only: a dollar-sourced amount (cents) is shown in ₹ at INR_PER_USD (₹100 = $1). Rupee amounts pass through. */
export const candidateInrMinor = (amountMinor: number, currency?: string | null): number =>
  String(currency ?? "INR").toUpperCase() === "USD" ? Math.round(amountMinor * INR_PER_USD) : amountMinor;
