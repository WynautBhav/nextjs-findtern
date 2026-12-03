import { formatDate, formatMoney } from "../../format.ts";
import { isFullWaiver } from "../../full-waiver.ts";
import { promoState, type PromoState } from "../../promo-rules.ts";
import type { CsvColumn } from "../csv.ts";
import { parseDateRange } from "../date-range.ts";

/**
 * Billing & payments › Intern › Promo codes (owner sketch, 2 Dec 2026), pure (no DB, no React): the row of one intern
 * promo code, the Active / Past split, the filters a URL may carry, the summary strip and the CSV columns. The page, the
 * strip, the tab counts and the export all read these, so a figure on screen is the figure in the file.
 */

export type PromoStatus = "active" | "inactive" | "expired" | "full";
export const PROMO_STATUSES: readonly PromoStatus[] = ["active", "inactive", "expired", "full"];
export const PROMO_STATUS_LABEL: Record<PromoStatus, string> = { active: "Active", inactive: "Inactive", expired: "Expired", full: "Full" };
const STATUS_OF: Record<PromoState, PromoStatus> = { active: "active", off: "inactive", expired: "expired", "used up": "full" };

export type PromoType = "college" | "individual";
export const PROMO_TYPES: readonly PromoType[] = ["college", "individual"];
export const PROMO_TYPE_LABEL: Record<PromoType, string> = { college: "College", individual: "Individual" };

export type DiscountKind = "fixed" | "percentage";
export const DISCOUNT_LABEL: Record<DiscountKind, string> = { fixed: "Fixed ₹", percentage: "Percentage" };

/** The columns of `promo_codes` this reads (rows with appliesTo intern or both). */
export type PromoSource = {
  id: string;
  code: string;
  description: string | null;
  discountType: string;
  /** A percentage, or paise for a fixed amount. */
  discountValue: number;
  maxUsages: number | null;
  usedCount: number;
  validFrom: Date | string | null;
  validUntil: Date | string | null;
  isActive: boolean;
  appliesTo: string | null;
  collegeId: string | null;
  createdAt: Date | string | null;
};

/** One redemption by an intern (promo_code_usages), ₹ paise. */
export type PromoUsage = { promoCodeId: string; userId: string; discountMinor: number };

export type InternPromoRow = {
  id: string;
  code: string;
  description: string | null;
  type: PromoType;
  status: PromoStatus;
  /** null = no limit. */
  seatsIssued: number | null;
  seatsFilled: number;
  discountKind: DiscountKind;
  discountLabel: string;
  /** The percentage, or paise for a fixed amount: what the Discount column sorts on, percentages before fixed amounts. */
  discountSort: number;
  /** Takes the whole payment: a 100% code or a full-waiver code. The list marks it in red. */
  fullWaiver: boolean;
  /** validFrom, else createdAt. ISO. */
  issuedAt: string | null;
  expiresAt: string | null;
  discountGivenMinor: number;
  studentIds: string[];
  students: number;
};

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);

export const discountLabelOf = (kind: DiscountKind, value: number) => (kind === "percentage" ? `${value}%` : formatMoney(value, "INR", { zeroLabel: false }));

export function buildPromoRows(promos: readonly PromoSource[], usages: readonly PromoUsage[], now: Date = new Date()): InternPromoRow[] {
  const by = new Map<string, PromoUsage[]>();
  for (const u of usages) by.set(u.promoCodeId, [...(by.get(u.promoCodeId) ?? []), u]);
  return promos.map((p) => {
    const used = by.get(p.id) ?? [];
    const studentIds = [...new Set(used.map((u) => u.userId))];
    const discountKind: DiscountKind = p.discountType === "fixed" ? "fixed" : "percentage";
    const waiver = isFullWaiver(p);
    const fullWaiver = waiver || (discountKind === "percentage" && p.discountValue >= 100);
    return {
      id: p.id,
      code: p.code,
      description: p.description,
      type: p.collegeId ? "college" : "individual",
      status: STATUS_OF[promoState({ isActive: p.isActive, validUntil: p.validUntil ? new Date(p.validUntil) : null, maxUsages: p.maxUsages, usedCount: p.usedCount }, now)],
      seatsIssued: p.maxUsages,
      seatsFilled: p.usedCount,
      discountKind,
      discountLabel: waiver ? "100%" : discountLabelOf(discountKind, p.discountValue),
      discountSort: (discountKind === "fixed" ? 1e10 : 0) + p.discountValue,
      fullWaiver,
      issuedAt: iso(p.validFrom ?? p.createdAt),
      expiresAt: iso(p.validUntil),
      discountGivenMinor: used.reduce((n, u) => n + u.discountMinor, 0),
      studentIds,
      students: studentIds.length,
    };
  });
}

/** Share of seats taken, 0 to 1; null when there is no cap to take a share of. */
export function seatShare(r: Pick<InternPromoRow, "seatsIssued" | "seatsFilled">): number | null {
  return r.seatsIssued && r.seatsIssued > 0 ? Math.min(1, r.seatsFilled / r.seatsIssued) : null;
}

/* ── Filters and the two views ───────────────────────────────────────── */

export type PromoView = "active" | "past";
export type PromoFilters = { view: PromoView; q: string; status?: PromoStatus; type?: PromoType; discount?: DiscountKind; from?: string; to?: string };

const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export function parsePromoFilters(params: Record<string, string | undefined>): PromoFilters {
  const f: PromoFilters = { view: params.view === "past" ? "past" : "active", q: (params.q ?? "").replaceAll("\u0000", "").trim() };
  if (PROMO_STATUSES.includes(params.status as PromoStatus)) f.status = params.status as PromoStatus;
  if (PROMO_TYPES.includes(params.type as PromoType)) f.type = params.type as PromoType;
  if (params.discount === "fixed" || params.discount === "percentage") f.discount = params.discount;
  if (day(params.from)) f.from = params.from;
  if (day(params.to)) f.to = params.to;
  return f;
}

const text = (r: InternPromoRow) =>
  [r.code, r.description ?? "", r.discountLabel, PROMO_STATUS_LABEL[r.status], PROMO_TYPE_LABEL[r.type], r.seatsIssued ?? "no limit", r.seatsFilled].join(" ").toLowerCase();

/**
 * Active = live right now; Past = everything else (switched off, ended, all seats taken). `filtered` is every filter but
 * the view, which the strip reads; `counts` are the two tabs' sizes under those same filters, so a tab's count is the
 * number of rows it opens.
 */
export function promoView(rows: readonly InternPromoRow[], f: PromoFilters): { rows: InternPromoRow[]; filtered: InternPromoRow[]; counts: Record<PromoView, number> } {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  const { from, toExclusive } = parseDateRange({ from: f.from, to: f.to });
  const filtered = rows.filter((r) => {
    if (words.length && !words.every((w) => text(r).includes(w))) return false;
    if (f.status && r.status !== f.status) return false;
    if (f.type && r.type !== f.type) return false;
    if (f.discount && r.discountKind !== f.discount) return false;
    // The code's life, issue to expiry, overlaps the range; a code with no expiry runs on.
    if (toExclusive && r.issuedAt && new Date(r.issuedAt) >= toExclusive) return false;
    if (from && r.expiresAt && new Date(r.expiresAt) < from) return false;
    return true;
  });
  const active = filtered.filter((r) => r.status === "active");
  const past = filtered.filter((r) => r.status !== "active");
  return { rows: f.view === "past" ? past : active, filtered, counts: { active: active.length, past: past.length } };
}

/* ── The strip ───────────────────────────────────────────────────────── */

export type PromoStrip = {
  codes: number;
  active: number;
  /** Seats over the codes that have a cap; codes with no limit are counted apart so the ratio stays true. */
  seatsIssued: number;
  seatsFilled: number;
  unlimitedCodes: number;
  discountGivenMinor: number;
  /** Distinct students, counted once even when they used two codes. */
  students: number;
};

export function promoStrip(rows: readonly InternPromoRow[]): PromoStrip {
  const capped = rows.filter((r) => r.seatsIssued !== null);
  return {
    codes: rows.length,
    active: rows.filter((r) => r.status === "active").length,
    seatsIssued: capped.reduce((n, r) => n + (r.seatsIssued ?? 0), 0),
    seatsFilled: capped.reduce((n, r) => n + r.seatsFilled, 0),
    unlimitedCodes: rows.length - capped.length,
    discountGivenMinor: rows.reduce((n, r) => n + r.discountGivenMinor, 0),
    students: new Set(rows.flatMap((r) => r.studentIds)).size,
  };
}

/* ── Columns: the screen and the CSV read this one list ──────────────── */

export type PromoColumnKey = "promo" | "type" | "status" | "seatsIssued" | "seatsFilled" | "discount" | "issued" | "expiry";
export const PROMO_COLUMNS: { key: PromoColumnKey; header: string; numeric?: boolean; text: (r: InternPromoRow) => string }[] = [
  { key: "promo", header: "Promo", text: (r) => r.code },
  { key: "type", header: "Type", text: (r) => PROMO_TYPE_LABEL[r.type] },
  { key: "status", header: "Status", text: (r) => PROMO_STATUS_LABEL[r.status] },
  { key: "seatsIssued", header: "Seats issued", numeric: true, text: (r) => (r.seatsIssued === null ? "No limit" : String(r.seatsIssued)) },
  { key: "seatsFilled", header: "Seats filled", numeric: true, text: (r) => String(r.seatsFilled) },
  { key: "discount", header: "Discount", numeric: true, text: (r) => r.discountLabel },
  { key: "issued", header: "Date issued", text: (r) => (r.issuedAt ? formatDate(r.issuedAt) : "") },
  { key: "expiry", header: "Expiry", text: (r) => (r.expiresAt ? formatDate(r.expiresAt) : "") },
];
export const PROMO_CSV_COLUMNS: CsvColumn<InternPromoRow>[] = PROMO_COLUMNS.map((c) => ({ header: c.header, value: c.text }));
