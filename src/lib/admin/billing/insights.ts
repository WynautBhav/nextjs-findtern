import { istMonthKey, istMonthLabel } from "../revenue.ts";
import { consolidateInr, NO_MONEY, sumMoney, type Money } from "./currency.ts";
import type { BillingRecord, FlowMonth, RankRow } from "./types.ts";

/**
 * Billing charts, read side. Pure: every figure here is computed from the same `BillingRecord` rows the KPI cards and
 * lists use, so a bar, its tooltip and the list it opens cannot disagree. Money is INR-equivalent (USD at the fixed
 * ₹100 rate) only for bar length and the month totals; `approx` says when any USD went in.
 */

const minorOf = (m: Money | null) => (m ? consolidateInr(m).minor : 0);
const hasUsd = (rows: BillingRecord[]) => rows.some((r) => (r.money?.usd ?? 0) !== 0);
const tagged = (rows: BillingRecord[], dir: "In" | "Out") => rows.map((r) => ({ ...r, tag: r.tag ? `${dir} · ${r.tag}` : dir }));

/** Money in and out per India month over `months` (oldest first), plus one drill-down list per month. */
export function monthlyFlow(inRows: BillingRecord[], outRows: BillingRecord[], months: string[]) {
  const pick = (rows: BillingRecord[], key: string) => rows.filter((r) => istMonthKey(r.at) === key);
  const points: FlowMonth[] = months.map((key) => {
    const i = pick(inRows, key);
    const o = pick(outRows, key);
    return {
      key,
      label: istMonthLabel(key),
      inMinor: i.reduce((n, r) => n + minorOf(r.money), 0),
      outMinor: o.reduce((n, r) => n + minorOf(r.money), 0),
      inCount: i.length,
      outCount: o.length,
      view: `month:${key}`,
    };
  });
  const views: [string, string, BillingRecord[]][] = months.map((key) => [
    `month:${key}`,
    `Money in and out, ${istMonthLabel(key)} ${key.slice(0, 4)}`,
    [...tagged(pick(inRows, key), "In"), ...tagged(pick(outRows, key), "Out")],
  ]);
  return { points, views, approx: hasUsd(inRows) || hasUsd(outRows) };
}

/**
 * Groups rows by `keyOf`, ranks the groups by money (INR-equivalent), and returns the top `limit` with one list each.
 * Ties keep the larger count first, then the label, so the order is stable between loads.
 */
export function rankBy(rows: BillingRecord[], keyOf: (r: BillingRecord) => string, labelOf: (r: BillingRecord) => string, limit = 6) {
  const groups = new Map<string, BillingRecord[]>();
  for (const r of rows) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r]);
  const all = [...groups.entries()]
    .map(([key, list]) => {
      const money = list.reduce((acc, r) => (r.money ? sumMoney(acc, r.money) : acc), NO_MONEY);
      return { key, label: labelOf(list[0]), money, minor: minorOf(money), count: list.length, list };
    })
    .sort((a, b) => b.minor - a.minor || b.count - a.count || a.label.localeCompare(b.label));
  const top = all.slice(0, limit);
  const out: RankRow[] = top.map((g, i) => ({ key: g.key, label: g.label, money: g.money, minor: g.minor, count: g.count, view: `rank:${i}` }));
  const views: [string, string, BillingRecord[]][] = top.map((g, i) => [`rank:${i}`, g.label, g.list]);
  return { rows: out, views, groups: all.length, approx: hasUsd(rows) };
}

/** Each step's share of the first step and of the step before it, as whole percentages (0 when the base is 0). */
export function funnelRates(steps: number[]) {
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
  return steps.map((n, i) => ({ ofFirst: pct(n, steps[0] ?? 0), ofPrev: i === 0 ? 100 : pct(n, steps[i - 1]) }));
}

/** A promo discount as a share of the price before the code: 0 when nothing came off. */
export function discountPct(discountMinor: number, paidMinor: number): number {
  const d = Math.max(0, Number(discountMinor) || 0);
  const p = Math.max(0, Number(paidMinor) || 0);
  return d > 0 ? (d / (d + p)) * 100 : 0;
}

/**
 * Promo use in ten discount bands (0–10% … 90–100%; exactly 10% falls in 10–20%, 100% in 90–100%), the most-used codes,
 * and one list per band and per code. `prefix` keeps two series' view keys apart on the All tab.
 */
export function promoUsage(items: { pct: number; code: string; record: BillingRecord }[], prefix: string, topCodes = 3) {
  const bands = Array.from({ length: 10 }, (_, i) => ({ label: `${i * 10}–${i * 10 + 10}%`, rows: [] as BillingRecord[] }));
  for (const it of items) bands[Math.min(9, Math.max(0, Math.floor(it.pct / 10)))].rows.push(it.record);
  const byCode = new Map<string, BillingRecord[]>();
  for (const it of items) byCode.set(it.code, [...(byCode.get(it.code) ?? []), it.record]);
  const codes = [...byCode.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, topCodes);
  const views: [string, string, BillingRecord[]][] = [
    ...bands.map((b, i): [string, string, BillingRecord[]] => [`${prefix}band:${i}`, `Promo codes, ${b.label} off`, b.rows]),
    ...codes.map(([code, rows], i): [string, string, BillingRecord[]] => [`${prefix}code:${i}`, `Promo code ${code}`, rows]),
  ];
  return {
    total: items.length,
    avgPct: items.length ? Math.round(items.reduce((s, it) => s + it.pct, 0) / items.length) : 0,
    distinctCodes: byCode.size,
    bands: bands.map((b, i) => ({ label: b.label, n: b.rows.length, view: `${prefix}band:${i}` })),
    codes: codes.map(([code, rows], i) => ({ code, n: rows.length, view: `${prefix}code:${i}` })),
    views,
  };
}
