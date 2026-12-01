import { companyLedger } from "../company-ledger.ts";
import { toInrMinor } from "../money.ts";
import type { PerHireFeeSetting } from "../../per-hire-fee.ts";

type Hire = { id: string; employerId: string; internId: string; projectId: string | null; status: string; offerDetails: unknown; currency: string | null; hiredAt?: Date | string | null };
type Order = { id: string; employerId: string; status: string; amountMinor: number; currency: string; paidAt: Date | string | null; createdAt: Date | string | null; raw: unknown };

/**
 * What each company was billed for each hire, in INR minor, by proposal id: the company ledger's total for the hire (paid so far
 * plus what is still due). The ledger only prices a hire that is still running, so a finished internship (`completed`) is
 * priced as the hire it was. A hire with no order on file is billed 0.
 */
export function billedByHire(hires: Hire[], orders: Order[], feeSetting?: PerHireFeeSetting): Map<string, number> {
  const out = new Map<string, number>();
  for (const employerId of new Set(hires.map((h) => h.employerId))) {
    const mine = hires.filter((h) => h.employerId === employerId).map((h) => ({ ...h, status: "hired" }));
    const ledger = companyLedger(mine, orders.filter((o) => o.employerId === employerId), undefined, feeSetting);
    for (const h of ledger.hires) out.set(h.proposalId, toInrMinor(h.totalMinor, h.currency));
  }
  return out;
}
