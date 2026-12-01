import { cache } from "react";
import { sql, type SQL } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { SETTLED_STATUSES } from "@/lib/refund-accounting";
import type { Money } from "@/lib/admin/billing/currency";
import type { GstTotals } from "@/lib/admin/gst-split";
import { frozenAddress } from "@/lib/gst";
import { invoiceBuyerOf } from "@/lib/invoice-buyer";
import { loadCollected, loadRefundedWithin, type Collected } from "@/lib/admin/receivables-load";
import { revenueAmountSql, revenueMinorOf } from "@/lib/admin/revenue";
import { realEmployerId } from "@/lib/admin/scope";

import { shapeFinance, shapeGst, shapePayouts, type FinanceFigures, type GstRow, type PayGroup, type PayoutFigures, type PayoutGroup } from "./finance";
import { timed } from "./timing";
import { bucketSql, rangeSql } from "./window-sql";
import type { ReportWindow, TrendSpec } from "./window";

/**
 * SQL for the Finance tab. Definitions are the existing money layer's (lib/admin/revenue.ts): a payment's moment
 * is `coalesce(paid_at, created_at)`, test employers are excluded, rupees and dollars are never converted or added, a college-drive
 * waiver is not a receipt. Aggregates only: GROUP BY with a few dozen groups at most.
 */

const EP = schema.employerPayments;
const IP = schema.internPayments;
const settled = sql.join(SETTLED_STATUSES.map((s) => sql`${s}`), sql`, `);

/** A positive whole number at one of the keys, as a bigint (text that is not all digits is ignored, never an error). */
const num = (path: SQL) => sql`(CASE WHEN ${path} ~ '^[0-9]+$' AND ${path} <> '0' THEN (${path})::bigint END)`;

/**
 * The promo discount on a payment row, SQL twin of `paymentPromo` (lib/admin/payment-promo.ts): first positive
 * figure of raw.promo.discountMinor, raw.discountMinor, raw.discountAmountMinor, then the order notes.
 */
function discountSql(raw: SQL): SQL {
  const keys = [
    sql`${raw}->'promo'->>'discountMinor'`, sql`${raw}->>'discountMinor'`, sql`${raw}->>'discountAmountMinor'`,
    sql`${raw}->'order'->'notes'->>'discountAmountMinor'`, sql`${raw}->'notes'->>'discountAmountMinor'`,
    sql`${raw}->'order'->'notes'->>'discountMinor'`, sql`${raw}->'notes'->>'discountMinor'`,
  ];
  return sql`coalesce(${sql.join(keys.map(num), sql`, `)}, 0)`;
}

/** A promo code is recorded somewhere `paymentPromo` looks. */
function hasPromoSql(raw: SQL): SQL {
  const keys = [sql`${raw}->'promo'->>'promoCode'`, sql`${raw}->'promo'->>'code'`, sql`${raw}->>'promoCode'`, sql`${raw}->>'promo_code'`, sql`${raw}->'order'->'notes'->>'promoCode'`, sql`${raw}->'notes'->>'promoCode'`];
  return sql`(coalesce(${sql.join(keys.map((k) => sql`nullif(trim(${k}), '')`), sql`, `)}, '') <> '')`;
}

function groupSql(kind: "employer" | "intern", range: { since: Date | null; until: Date | null }): SQL {
  const t = kind === "employer" ? EP : IP;
  const real = kind === "employer" ? sql`${realEmployerId(EP.employerId)}` : sql`true`;
  const moment = sql`coalesce(${t.paidAt}, ${t.createdAt})`;
  const raw = sql`${t.raw}`;
  // Revenue, like "Received" and the trend: a payroll invoice's pass-through salary is the intern's, not Findtern's.
  return sql`SELECT ${kind} AS kind, lower(${t.status}) AS status, upper(${t.currency}) AS currency, lower(${t.gateway}) AS gateway,
      lower(coalesce(${raw}->>'paymentMethod', ${raw}->>'method', '')) AS method, (${t.amountMinor} = 0) AS zero, ${hasPromoSql(raw)} AS promo,
      count(*)::int AS count, coalesce(sum(${revenueAmountSql(t.amountMinor, t.raw)}), 0)::bigint AS amount_minor, coalesce(sum(${discountSql(raw)}), 0)::bigint AS discount_minor
    FROM ${t} WHERE ${real} AND ${rangeSql(moment, range.since, range.until)}
    GROUP BY 1, 2, 3, 4, 5, 6, 7`;
}

/**
 * Every payment received in the window with its own frozen buyer, for the GST split: employer orders (the invoice's buyer
 * snapshot, else the company profile), intern fees (the state and PIN frozen at checkout, else the profile) and college seat
 * batches (the college's GSTIN and state). Same rows as Collected: settled, not a waiver, above zero, test employers out.
 * shortcut: rows are read and split in code (the buyer's state needs GSTIN / PIN / name rules), upgrade to a per-state SQL
 * rollup if a window ever holds more than a few tens of thousands of payments.
 */
export async function loadGstRows(range: { since: Date | null; until: Date | null }): Promise<GstRow[]> {
  const db = getDb();
  const csb = schema.collegeSeatBatches;
  const E = schema.employers;
  const O = schema.internOnboarding;
  const C = schema.colleges;
  const [employer, intern, college] = await Promise.all([
    db
      .select({ id: EP.id, amountMinor: EP.amountMinor, currency: EP.currency, raw: EP.raw, gateway: EP.gateway, companyName: E.companyName, companyEmail: E.companyEmail, gstNumber: E.gstNumber, country: E.country, city: E.city, state: E.state, billingPincode: E.billingPincode })
      .from(EP)
      .leftJoin(E, sql`${E.id} = ${EP.employerId}`)
      .where(sql`${EP.status} IN (${settled}) AND ${realEmployerId(EP.employerId)} AND ${EP.gateway} <> 'promo_full_waiver' AND ${EP.amountMinor} > 0 AND ${rangeSql(sql`coalesce(${EP.paidAt}, ${EP.createdAt})`, range.since, range.until)}`),
    db
      .select({ id: IP.id, amountMinor: IP.amountMinor, currency: IP.currency, raw: IP.raw, state: O.state, pinCode: O.pinCode })
      .from(IP)
      .leftJoin(O, sql`${O.userId} = ${IP.internId}`)
      .where(sql`${IP.status} = 'paid' AND ${IP.gateway} <> 'college_drive' AND ${IP.gateway} <> 'promo_full_waiver' AND ${IP.amountMinor} > 0 AND ${rangeSql(sql`coalesce(${IP.paidAt}, ${IP.createdAt})`, range.since, range.until)}`),
    db
      .select({ id: csb.id, amountMinor: csb.amountMinor, gstin: C.gstin, state: C.state })
      .from(csb)
      .innerJoin(C, sql`${C.id} = ${csb.collegeId}`)
      .where(sql`${csb.status} = 'paid' AND ${csb.amountMinor} > 0 AND ${rangeSql(sql`coalesce(${csb.paidAt}, ${csb.createdAt})`, range.since, range.until)}`),
  ]);
  return [
    ...employer.map((r) => ({ rowId: `order:${r.id}`, amountMinor: revenueMinorOf({ amountMinor: r.amountMinor, raw: r.raw }), currency: r.currency || "INR", buyer: invoiceBuyerOf(r.raw, { companyName: r.companyName, companyEmail: r.companyEmail, gstNumber: r.gstNumber, country: r.country, city: r.city, state: r.state, billingPincode: r.billingPincode }) })),
    ...intern.map((r) => ({ rowId: `fee:${r.id}`, amountMinor: r.amountMinor, currency: r.currency || "INR", buyer: frozenAddress(r.raw, { state: r.state, pincode: r.pinCode }) })),
    ...college.map((r) => ({ rowId: `college_batch:${r.id}`, amountMinor: r.amountMinor, currency: "INR", buyer: { gstin: r.gstin, state: r.state, country: "India" } })),
  ];
}

export type FinanceData = {
  figures: FinanceFigures;
  payouts: PayoutFigures;
  /** GST collected in the window, split by each payment's own buyer: CGST, SGST, IGST and the total (college seats included). */
  gst: { totals: GstTotals; rupeeCount: number; exportCount: number };
  /** College seat sales received in the window (count, rupees): part of Received on Money in/out. */
  college: { count: number; inrMinor: number };
  /** Received per the existing loader (employer + intern + college), same window: the reconciliation anchor. */
  received: Collected;
  receivedPrev: Collected | null;
  refundedPrev: Money | null;
};

const n = (v: unknown) => Number(v ?? 0);

/** Everything the glance and cycle sections need, once per request (React `cache`), in five parallel queries. */
export const loadFinance = cache(async (since: number | null, until: number | null, prevSince: number | null, prevUntil: number | null): Promise<FinanceData> => {
  const db = getDb();
  const range = { since: since === null ? null : new Date(since), until: until === null ? null : new Date(until) };
  const prev = prevSince === null ? null : { since: new Date(prevSince), until: prevUntil === null ? null : new Date(prevUntil) };
  const csb = schema.collegeSeatBatches;
  const payouts = schema.internPayouts;
  const [groups, payoutRows, college, gstRows, received, refunded, receivedPrev, refundedPrev] = await Promise.all([
    timed("finance", "payment-groups", () =>
      db
        .execute(sql`${groupSql("employer", range)} UNION ALL ${groupSql("intern", range)} LIMIT 500`)
        .then((r) => (r.rows as Record<string, unknown>[]).map<PayGroup>((x) => ({
          kind: x.kind as PayGroup["kind"], status: String(x.status), currency: String(x.currency), gateway: String(x.gateway), method: String(x.method),
          zero: Boolean(x.zero), promo: Boolean(x.promo), count: n(x.count), amountMinor: n(x.amount_minor), discountMinor: n(x.discount_minor),
        }))),
    ),
    timed("finance", "payout-groups", () =>
      db
        .execute(sql`SELECT ${payouts.kind} AS kind, lower(${payouts.status}) AS status, upper(${payouts.currency}) AS currency, count(*)::int AS count, coalesce(sum(${payouts.amountMinor}), 0)::bigint AS amount_minor
          FROM ${payouts} WHERE ${rangeSql(sql`coalesce(${payouts.paidAt}, ${payouts.createdAt})`, range.since, range.until)} GROUP BY 1, 2, 3 LIMIT 100`)
        .then((r) => (r.rows as Record<string, unknown>[]).map<PayoutGroup>((x) => ({ kind: String(x.kind), status: String(x.status), currency: String(x.currency), count: n(x.count), amountMinor: n(x.amount_minor) }))),
    ),
    timed("finance", "college-seats", () =>
      db
        .execute(sql`SELECT count(*)::int AS count, coalesce(sum(${csb.amountMinor}), 0)::bigint AS minor FROM ${csb}
          WHERE ${csb.status} = 'paid' AND ${rangeSql(sql`coalesce(${csb.paidAt}, ${csb.createdAt})`, range.since, range.until)}`)
        .then((r) => ({ count: n(r.rows[0]?.count), inrMinor: n(r.rows[0]?.minor) })),
    ),
    timed("finance", "gst-rows", () => loadGstRows(range)),
    timed("finance", "received", () => loadCollected(range)),
    timed("finance", "refunded", () => loadRefundedWithin(range)),
    prev ? timed("finance", "received-prev", () => loadCollected(prev)) : Promise.resolve(null),
    prev ? timed("finance", "refunded-prev", () => loadRefundedWithin(prev)) : Promise.resolve(null),
  ]);
  return {
    figures: shapeFinance(groups, { refunded }),
    payouts: shapePayouts(payoutRows),
    gst: shapeGst(gstRows),
    college,
    received,
    receivedPrev,
    refundedPrev,
  };
});

/** Stable arguments for the cached loader (dates as numbers: `cache` compares by identity). */
export const financeFor = (w: ReportWindow) => loadFinance(w.since?.getTime() ?? null, w.until?.getTime() ?? null, w.prevSince?.getTime() ?? null, w.prevUntil?.getTime() ?? null);

export type TrendRow = { key: string; employerMinor: number; internMinor: number; collegeMinor: number; employerUsdMinor: number; internUsdMinor: number; inrCount: number; usdCount: number };

/** Collected per bucket by source, rupees and dollars apart, and INR vs USD transaction counts (waivers and zero-amount rows are not transactions). */
export async function loadFinanceTrend(spec: TrendSpec): Promise<TrendRow[]> {
  const db = getDb();
  const csb = schema.collegeSeatBatches;
  const since = spec.since;
  const rows = await timed("finance", "trend", () =>
    db
      .execute(sql`SELECT ${bucketSql(sql`received_at`, spec.bucket)} AS k, source, currency,
          coalesce(sum(amount_minor), 0)::bigint AS minor,
          count(*) FILTER (WHERE amount_minor > 0)::int AS n
        FROM (
          SELECT 'employer' AS source, ${revenueAmountSql(EP.amountMinor, EP.raw)} AS amount_minor, upper(${EP.currency}) AS currency, coalesce(${EP.paidAt}, ${EP.createdAt}) AS received_at
            FROM ${EP} WHERE ${EP.status} IN (${settled}) AND ${realEmployerId(EP.employerId)}
          UNION ALL
          SELECT 'intern', ${IP.amountMinor}, upper(${IP.currency}), coalesce(${IP.paidAt}, ${IP.createdAt})
            FROM ${IP} WHERE ${IP.status} = 'paid' AND ${IP.gateway} <> 'college_drive'
          UNION ALL
          SELECT 'college', ${csb.amountMinor}, 'INR', coalesce(${csb.paidAt}, ${csb.createdAt}) FROM ${csb} WHERE ${csb.status} = 'paid'
        ) r WHERE ${rangeSql(sql`received_at`, since, null)} GROUP BY 1, 2, 3 LIMIT 1000`)
      .then((r) => r.rows as { k: string; source: string; currency: string; minor: string | number; n: number }[]),
  );
  const by = new Map<string, TrendRow>();
  for (const r of rows) {
    const t = by.get(r.k) ?? { key: r.k, employerMinor: 0, internMinor: 0, collegeMinor: 0, employerUsdMinor: 0, internUsdMinor: 0, inrCount: 0, usdCount: 0 };
    const usd = String(r.currency).toUpperCase() === "USD";
    if (r.source === "employer") t[usd ? "employerUsdMinor" : "employerMinor"] += n(r.minor);
    else if (r.source === "intern") t[usd ? "internUsdMinor" : "internMinor"] += n(r.minor);
    else t.collegeMinor += n(r.minor);
    if (usd) t.usdCount += n(r.n);
    else t.inrCount += n(r.n);
    by.set(r.k, t);
  }
  return [...by.values()];
}
