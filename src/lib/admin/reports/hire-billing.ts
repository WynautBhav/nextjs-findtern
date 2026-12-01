import { companyLedger } from "../company-ledger.ts";
import type { PerHireFeeSetting } from "../../per-hire-fee.ts";

type Hire = { id: string; employerId: string; internId: string; projectId: string | null; status: string; offerDetails: unknown; currency: string | null; hiredAt?: Date | string | null };
type Order = { id: string; employerId: string; status: string; amountMinor: number; currency: string; paidAt: Date | string | null; createdAt: Date | string | null; raw: unknown };

/**
 * What each company was billed for each hire, in the hire's own currency (never converted), by proposal id: the company ledger's total for the hire (paid so far
 * plus what is still due). The ledger only prices a hire that is still running, so a finished internship (`completed`) is
 * priced as the hire it was. A hire with no order on file has no entry (the screen shows "-").
 */
export function billedByHire(hires: Hire[], orders: Order[], feeSetting?: PerHireFeeSetting): Map<string, { minor: number; currency: string }> {
  const out = new Map<string, { minor: number; currency: string }>();
  for (const employerId of new Set(hires.map((h) => h.employerId))) {
    const mine = hires.filter((h) => h.employerId === employerId).map((h) => ({ ...h, status: "hired" }));
    const ledger = companyLedger(mine, orders.filter((o) => o.employerId === employerId), undefined, feeSetting);
    // Nothing paid and nothing due means no order names this hire: leave it out (shown as "-"), never a made-up ₹0.
    for (const h of ledger.hires) if (h.totalMinor > 0 || h.paidMinor > 0) out.set(h.proposalId, { minor: h.totalMinor, currency: String(h.currency || "INR").toUpperCase() });
  }
  return out;
}
