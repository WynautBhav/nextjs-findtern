import { orderRefunds } from "../refund-accounting.ts";

/**
 * The Employer refunds tab of /admin/refunds: every processed refund on an employer order (Razorpay and manual), and
 * per-company totals with ₹ and $ kept apart (owner: never one blended figure). Totals are `orderRefunds` sums, the
 * same figure the company ledger, Reports and the Orders "Refunded" tile read, so the screens agree. Pure.
 */

type OrderLike = { id: string; orderId: string; employerId: string; companyName: string | null; currency: string; amountMinor: number; status: string; raw: unknown };

export type EmployerRefundRow = {
  refundId: string;
  orderRowId: string;
  orderId: string;
  employerId: string;
  companyName: string;
  currency: "INR" | "USD";
  amountMinor: number;
  at: string | null;
  source: "manual" | "razorpay";
  reference: string | null;
  reason: string | null;
};
export type CompanyRefundTotal = { employerId: string; companyName: string; inrMinor: number; usdMinor: number; count: number };

export function employerRefundLedger(orders: readonly OrderLike[]): { rows: EmployerRefundRow[]; byCompany: CompanyRefundTotal[]; totals: { inrMinor: number; usdMinor: number } } {
  const rows: EmployerRefundRow[] = [];
  const by = new Map<string, CompanyRefundTotal>();
  for (const o of orders) {
    const v = orderRefunds(o);
    if (v.refunds.length === 0) continue;
    const currency = v.currency === "USD" ? "USD" : "INR";
    const companyName = o.companyName || "Unknown employer";
    for (const r of v.refunds) {
      rows.push({
        refundId: r.id,
        orderRowId: o.id,
        orderId: o.orderId,
        employerId: o.employerId,
        companyName,
        currency,
        amountMinor: r.amountMinor,
        at: r.at ?? null,
        source: r.source === "manual" ? "manual" : "razorpay",
        reference: r.reference ?? null,
        reason: r.reason ?? null,
      });
    }
    const t = by.get(o.employerId) ?? { employerId: o.employerId, companyName, inrMinor: 0, usdMinor: 0, count: 0 };
    if (currency === "USD") t.usdMinor += v.refundedMinor;
    else t.inrMinor += v.refundedMinor;
    t.count += v.refunds.length;
    by.set(o.employerId, t);
  }
  rows.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  const byCompany = [...by.values()].sort((a, b) => b.inrMinor - a.inrMinor || b.usdMinor - a.usdMinor);
  return { rows, byCompany, totals: { inrMinor: byCompany.reduce((s, c) => s + c.inrMinor, 0), usdMinor: byCompany.reduce((s, c) => s + c.usdMinor, 0) } };
}
