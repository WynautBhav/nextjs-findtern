/**
 * The Finance tab's figures, shaped from grouped database rows. Pure: no DB, no React.
 *
 * Every definition is the existing money layer's (lib/admin/revenue.ts, receivables-load.ts), so the tab
 * reconciles with Orders, Intern invoices, Transactions, Payouts and Money in/out:
 *   - COLLECTED = settled employer orders (paid, refunded, partially_refunded) plus paid intern activation fees that
 *     are not college-drive waivers, rupees and dollars apart (never converted or added). Waived (full-promo)
 *     orders add 0 and are counted apart.
 *   - DISCOUNTS = the promo discount recorded on settled rows (waived orders included: a full waiver IS a discount).
 *   - REFUNDS = `loadRefundedWithin` (refunds dated in the period), passed in; collected stays gross.
 *   - GST = `shapeGst`: the split of each rupee payment by its own buyer (CGST + SGST or IGST), none on dollar orders (export).
 */
import { addMoney, NO_MONEY, type Money } from "../billing/currency.ts";
import { gstOf, sumGst, type GstTotals, type RowBuyer } from "../gst-split.ts";
import { isSettledStatus } from "../../refund-accounting.ts";

export const WAIVER_METHOD = "promo_full_waiver";
const DRIVE_WAIVER_GATEWAY = "college_drive";
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

/**
 * A complimentary order: the full-waiver promo (gateway or method `promo_full_waiver`, being added), or the
 * existing shapes of the same thing: the legacy 100%-code row (gateway `free`, amount 0) or a zero-amount
 * order that carries a promo code or recorded discount. A plain ₹0 order with none of those is not.
 * Only string comparisons, so it is right before and after the new flag ships.
 */
export function isWaivedOrder(o: { gateway?: string | null; method?: string | null; amountMinor?: number | null; promoCode?: string | null; discountMinor?: number | null }): boolean {
  if (norm(o.gateway) === WAIVER_METHOD || norm(o.method) === WAIVER_METHOD) return true;
  if (Number(o.amountMinor ?? 1) !== 0) return false;
  return norm(o.gateway) === "free" || Boolean(norm(o.promoCode)) || Number(o.discountMinor ?? 0) > 0;
}

export type PayGroup = {
  kind: "employer" | "intern";
  status: string;
  currency: string;
  gateway: string;
  method: string;
  /** amount_minor = 0 */
  zero: boolean;
  /** a promo code is recorded on the row */
  promo: boolean;
  count: number;
  amountMinor: number;
  discountMinor: number;
};

/** A count and its money, rupees and dollars apart. */
type Cell = { count: number; money: Money };
const cell = (): Cell => ({ count: 0, money: NO_MONEY });
const add = (c: Cell, count: number, amountMinor: number, currency: string) => {
  c.count += count;
  c.money = addMoney(c.money, amountMinor, currency);
};

export type OrderStatusKey = "paid" | "refunded" | "partially_refunded" | "unpaid" | "failed" | "other";
export const statusKey = (status: string): OrderStatusKey => {
  const s = norm(status);
  if (s === "paid" || s === "refunded" || s === "partially_refunded") return s;
  if (["created", "pending", "unpaid", "attempted", "open", "processing"].includes(s)) return "unpaid";
  if (["failed", "cancelled", "canceled", "expired"].includes(s)) return "failed";
  return "other";
};
const statusCells = (): Record<OrderStatusKey, Cell> => ({ paid: cell(), refunded: cell(), partially_refunded: cell(), unpaid: cell(), failed: cell(), other: cell() });

export type FinanceFigures = {
  collected: Money;
  collectedCount: number;
  refunded: Money;
  netCollected: Money;
  discount: { employer: Money; intern: Money; total: Money };
  employer: { orders: Cell; collected: Cell; notCollected: Cell; byStatus: Record<OrderStatusKey, Cell> };
  intern: { fees: Cell; collected: Cell; notCollected: Cell; byStatus: Record<OrderStatusKey, Cell> };
  currency: { INR: { count: number; minor: number }; USD: { count: number; minor: number } };
  waived: { count: number; employer: number; intern: number; /** amount + discount of waived rows, per currency; null when none of them recorded a discount. */ list: Money | null; collegeDrive: number };
};

export function shapeFinance(groups: readonly PayGroup[], opts: { refunded: Money }): FinanceFigures {
  const f: FinanceFigures = {
    collected: NO_MONEY, collectedCount: 0, refunded: opts.refunded, netCollected: NO_MONEY,
    discount: { employer: NO_MONEY, intern: NO_MONEY, total: NO_MONEY },
    employer: { orders: cell(), collected: cell(), notCollected: cell(), byStatus: statusCells() },
    intern: { fees: cell(), collected: cell(), notCollected: cell(), byStatus: statusCells() },
    currency: { INR: { count: 0, minor: 0 }, USD: { count: 0, minor: 0 } },
    waived: { count: 0, employer: 0, intern: 0, list: NO_MONEY, collegeDrive: 0 },
  };
  let waivedWithDiscount = 0;
  for (const g of groups) {
    const side = g.kind === "employer" ? f.employer : f.intern;
    const total = g.kind === "employer" ? f.employer.orders : f.intern.fees;
    add(total, g.count, g.amountMinor, g.currency);
    add(side.byStatus[statusKey(g.status)], g.count, g.amountMinor, g.currency);

    // Money received: employer = settled labels; intern = paid (the drive waiver is no receipt).
    const settled = g.kind === "employer" ? isSettledStatus(g.status) : norm(g.status) === "paid";
    if (!settled) {
      add(side.notCollected, g.count, g.amountMinor, g.currency);
      continue;
    }
    if (g.kind === "intern" && norm(g.gateway) === DRIVE_WAIVER_GATEWAY) {
      f.waived.collegeDrive += g.count;
      continue;
    }
    f.discount[g.kind] = addMoney(f.discount[g.kind], g.discountMinor, g.currency);
    f.discount.total = addMoney(f.discount.total, g.discountMinor, g.currency);
    const waived = isWaivedOrder({ gateway: g.gateway, method: g.method, amountMinor: g.zero ? 0 : 1, promoCode: g.promo ? "x" : null, discountMinor: g.discountMinor });
    if (waived) {
      f.waived.count += g.count;
      f.waived[g.kind] += g.count;
      if (g.discountMinor > 0) {
        waivedWithDiscount += g.count;
        f.waived.list = addMoney(addMoney(f.waived.list ?? NO_MONEY, g.amountMinor, g.currency), g.discountMinor, g.currency);
      }
      continue;
    }
    add(side.collected, g.count, g.amountMinor, g.currency);
    f.collected = addMoney(f.collected, g.amountMinor, g.currency);
    f.collectedCount += g.count;
    const bucket = norm(g.currency) === "usd" ? f.currency.USD : f.currency.INR;
    bucket.count += g.count;
    bucket.minor += g.amountMinor;
  }
  if (f.waived.count > 0 && waivedWithDiscount === 0) f.waived.list = null;
  f.netCollected = { inr: f.collected.inr - f.refunded.inr, usd: f.collected.usd - f.refunded.usd };
  return f;
}

// ---------------------------------------------------------------------- GST

/** One collected payment as GST sees it: what was received (GST-inclusive), its currency and its own buyer (frozen on the payment). */
export type GstRow = { amountMinor: number; currency: string; buyer: RowBuyer; /** The money report row this payment is: `order:<id>`, `fee:<id>` or `college_batch:<id>`. */ rowId?: string };

/**
 * GST collected over the payments received in the window: employer orders, intern activation fees and college seat
 * batches, each split by its own buyer's place of supply (gst-split.ts: Rajasthan CGST + SGST, any other state IGST,
 * a USD buyer an export with none). Replaces the old hardcoded 18% that skipped college seats.
 */
export function shapeGst(rows: readonly GstRow[]): { totals: GstTotals; rupeeCount: number; exportCount: number } {
  const splits = rows.map((r) => gstOf(r.amountMinor, r.currency, r.buyer));
  const exports = splits.filter((s) => s.mode === "export").length;
  return { totals: sumGst(splits), rupeeCount: splits.length - exports, exportCount: exports };
}

// ------------------------------------------------------------------ payouts

export type PayoutGroup = { kind: string; status: string; currency: string; count: number; amountMinor: number };
export type PayoutFigures = {
  stipend: { paid: Cell; pending: Cell; failed: Cell; other: Cell };
  completionBonus: { paid: Cell; pending: Cell; failed: Cell; other: Cell };
  /** Salary paid by Findtern payroll to full-time hires: money out, but never a stipend. */
  payroll: { paid: Cell; pending: Cell; failed: Cell; other: Cell };
  /** Status `paid`, every kind: what Payouts and Money in/out call paid out (before college withdrawals). */
  paidOut: Money;
  paidOutCount: number;
  /** Status `pending`, every kind: what the Payouts page calls pending. */
  pending: Money;
  pendingCount: number;
};

export function shapePayouts(groups: readonly PayoutGroup[]): PayoutFigures {
  const blank = () => ({ paid: cell(), pending: cell(), failed: cell(), other: cell() });
  const out: PayoutFigures = { stipend: blank(), completionBonus: blank(), payroll: blank(), paidOut: NO_MONEY, paidOutCount: 0, pending: NO_MONEY, pendingCount: 0 };
  for (const g of groups) {
    const s = norm(g.status);
    const key = s === "paid" || s === "pending" || s === "failed" ? s : "other";
    add((norm(g.kind) === "completion_bonus" ? out.completionBonus : norm(g.kind) === "payroll" ? out.payroll : out.stipend)[key], g.count, g.amountMinor, g.currency);
    if (s === "paid") {
      out.paidOut = addMoney(out.paidOut, g.amountMinor, g.currency);
      out.paidOutCount += g.count;
    } else if (s === "pending") {
      out.pending = addMoney(out.pending, g.amountMinor, g.currency);
      out.pendingCount += g.count;
    }
  }
  return out;
}
