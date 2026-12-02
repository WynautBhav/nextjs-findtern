import type { CsvColumn } from "../csv.ts";
import { istDayKey } from "../revenue.ts";
import { PAYMENT_TYPES, type PaymentType } from "./contract.ts";

/**
 * Billing & payments › Intern › Payments to the candidates (owner sketch, 2 Dec 2026), pure (no DB, no React): one row
 * per candidate over what Findtern paid them (paid stipends, completion bonuses and payroll salaries, and refunds of what
 * they paid) and what is queued next. The page, its figures and its CSV all read `paymentsView`, so they cannot differ.
 * Everything is ₹ (the loaders convert at the data layer).
 * shortcut: the view filters the whole set in memory (the other finance lists do the same); move it to SQL past a few tens of thousands of payments.
 */

export type PaidKind = "stipend" | "completion_bonus" | "payroll" | "guarantee_refund" | "refund";
export type PaidItem = { id: string; internId: string; kind: PaidKind; amountMinor: number; paidAt: string | null; referenceId: string | null };
/** A payout still to be paid (pending): the next stipend or completion bonus. */
export type UpcomingItem = { id: string; internId: string; kind: "stipend" | "completion_bonus"; amountMinor: number; scheduledFor: string | null; proposalId: string | null; offer: "internship" | "fulltime" | null };
export type Person = { internId: string; name: string; email: string | null; /** The promo code on their paid activation fee. */ promo: string | null };

/** The strip's figures: every kind of payment, and the four that add up to it. */
export type PaymentStrip = Record<"total" | PaymentType, number>;

export const KIND_LABEL: Record<PaidKind, string> = { stipend: "Stipend", completion_bonus: "Completion bonus", payroll: "Payroll salary", guarantee_refund: "Guarantee refund", refund: "Refund" };
const TYPE_OF_KIND: Record<PaidKind, PaymentType> = { stipend: "stipend", completion_bonus: "bonus", payroll: "payroll", guarantee_refund: "refund", refund: "refund" };
const UPCOMING_TYPE: Record<UpcomingItem["kind"], PaymentType> = { stipend: "stipend", completion_bonus: "bonus" };
export const typeOfKind = (kind: PaidKind): PaymentType => TYPE_OF_KIND[kind];

export type PaymentFilters = { type?: PaymentType; /** "pending": candidates with an upcoming payment (older "Stipend payouts due" links). */ status?: "pending"; q: string };

/** `?type=` and `?status=` as older links carry them; `status=completed` is the plain history, so it is dropped. */
export function parsePaymentFilters(params: Record<string, string | undefined>): PaymentFilters {
  const f: PaymentFilters = { q: (params.q ?? "").replaceAll("\u0000", "").trim() };
  if (params.type && params.type in PAYMENT_TYPES) f.type = params.type as PaymentType;
  if (params.status === "pending") f.status = "pending";
  return f;
}

export type PaymentRow = {
  internId: string;
  internName: string;
  email: string | null;
  /** Sum of the payments in the filter (all kinds, or the one type), ₹ minor. A real zero for a candidate with nothing paid yet. */
  totalMinor: number;
  lastMinor: number | null;
  category: string | null;
  lastPaidAt: string | null;
  lastReference: string | null;
  promo: string | null;
  upcoming: { id: string; kind: UpcomingItem["kind"]; amountMinor: number; scheduledFor: string | null; label: string; proposalId: string | null; offer: UpcomingItem["offer"] } | null;
};

/** "Pay against internship offer", "Pay against FTE offer", "Completion bonus against internship offer". */
export function upcomingLabel(u: { kind: UpcomingItem["kind"]; offer: UpcomingItem["offer"] }): string {
  const offer = u.offer === "fulltime" ? "FTE" : u.offer === "internship" ? "internship" : null;
  if (u.kind === "completion_bonus") return offer ? `Completion bonus against ${offer} offer` : "Completion bonus";
  return offer ? `Pay against ${offer} offer` : "Stipend";
}

const byDateAsc = (a: string | null, b: string | null) => (a ?? "9999").localeCompare(b ?? "9999");
const latestFirst = (a: PaidItem, b: PaidItem) => (b.paidAt ?? "").localeCompare(a.paidAt ?? "") || b.id.localeCompare(a.id);
const sumOf = (list: readonly PaidItem[]) => list.reduce((n, i) => n + i.amountMinor, 0);

function group<T extends { internId: string }>(list: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const i of list) out.set(i.internId, [...(out.get(i.internId) ?? []), i]);
  return out;
}

/**
 * The list and its strip. History mode: candidates with at least one payment (of `f.type` when set). Pending mode
 * (`f.status`): candidates with an upcoming payment (of that type when set), first-timers included. The strip's four
 * kinds ignore `f.type` (each is what its tab opens) but follow the search and the pending filter, so the figure of the
 * selected tab always equals the sum of the rows below it.
 */
export function paymentsView(input: { paid: readonly PaidItem[]; upcoming: readonly UpcomingItem[]; people: readonly Person[] }, f: PaymentFilters): { rows: PaymentRow[]; strip: PaymentStrip } {
  const paidBy = group(input.paid);
  const upcomingBy = group([...input.upcoming].sort((a, b) => byDateAsc(a.scheduledFor, b.scheduledFor) || a.id.localeCompare(b.id)));
  const person = new Map(input.people.map((p) => [p.internId, p]));
  const ids = [...new Set([...paidBy.keys(), ...upcomingBy.keys()])];
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);

  const upcomingOf = (id: string, type: PaymentType | undefined) => (upcomingBy.get(id) ?? []).find((u) => !type || UPCOMING_TYPE[u.kind] === type);
  const passes = (id: string) => {
    if (words.length) {
      const p = person.get(id);
      const hay = [p?.name ?? "", p?.email ?? "", ...(paidBy.get(id) ?? []).map((i) => i.referenceId ?? "")].join(" ").toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return f.status === "pending" ? Boolean(upcomingOf(id, f.type)) : (paidBy.get(id)?.length ?? 0) > 0;
  };
  const base = ids.filter(passes);

  const strip: PaymentStrip = { total: 0, refund: 0, stipend: 0, payroll: 0, bonus: 0 };
  for (const id of base) for (const i of paidBy.get(id) ?? []) strip[TYPE_OF_KIND[i.kind]] += i.amountMinor;
  strip.total = strip.refund + strip.stipend + strip.payroll + strip.bonus;

  const rows = base
    .filter((id) => f.status === "pending" || !f.type || (paidBy.get(id) ?? []).some((i) => TYPE_OF_KIND[i.kind] === f.type))
    .map((id): PaymentRow => {
      const p = person.get(id);
      const mine = (paidBy.get(id) ?? []).filter((i) => !f.type || TYPE_OF_KIND[i.kind] === f.type).sort(latestFirst);
      const last = mine[0];
      const u = upcomingOf(id, f.type);
      return {
        internId: id,
        internName: p?.name.trim() || "Candidate",
        email: p?.email ?? null,
        totalMinor: sumOf(mine),
        lastMinor: last?.amountMinor ?? null,
        category: last ? KIND_LABEL[last.kind] : null,
        lastPaidAt: last?.paidAt ?? null,
        lastReference: last?.referenceId ?? null,
        promo: p?.promo ?? null,
        upcoming: u ? { id: u.id, kind: u.kind, amountMinor: u.amountMinor, scheduledFor: u.scheduledFor, label: upcomingLabel(u), proposalId: u.proposalId, offer: u.offer } : null,
      };
    })
    .sort((a, b) =>
      f.status === "pending"
        ? byDateAsc(a.upcoming?.scheduledFor ?? null, b.upcoming?.scheduledFor ?? null) || a.internName.localeCompare(b.internName)
        : (b.lastPaidAt ?? "").localeCompare(a.lastPaidAt ?? "") || a.internName.localeCompare(b.internName),
    );
  return { rows, strip };
}

/** The page's slice of the rows; the total stays the whole list. */
export const pageOf = <T>(rows: readonly T[], page: { offset: number; perPage: number }): T[] => rows.slice(page.offset, page.offset + page.perPage);

/* ── columns: one ordered list for the screen and the CSV ───────────────────────────────────────────────────────── */

export const PAYMENT_COLUMN_KEYS = ["name", "total", "last", "category", "lastDate", "upcoming", "promo", "upcomingTypes", "upcomingDate", "reference"] as const;
export type PaymentColumnKey = (typeof PAYMENT_COLUMN_KEYS)[number];
export const PAYMENT_HEADER: Record<PaymentColumnKey, string> = {
  name: "Name",
  total: "Total payments",
  last: "Last paid amount",
  category: "Category",
  lastDate: "Last payment date",
  upcoming: "Upcoming payment",
  promo: "Candidate promo used",
  upcomingTypes: "Upcoming pay types",
  upcomingDate: "Upcoming pay date",
  reference: "Last payment reference ID",
};

const plain = (minor: number | null | undefined) => (minor === null || minor === undefined ? "" : (minor / 100).toFixed(2));
const day = (iso: string | null | undefined) => (iso ? (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : (istDayKey(iso) ?? "")) : "");

const CSV_VALUE: Record<PaymentColumnKey, (r: PaymentRow) => string> = {
  name: (r) => r.internName,
  total: (r) => plain(r.totalMinor),
  last: (r) => plain(r.lastMinor),
  category: (r) => r.category ?? "",
  lastDate: (r) => day(r.lastPaidAt),
  upcoming: (r) => plain(r.upcoming?.amountMinor),
  promo: (r) => r.promo ?? "",
  upcomingTypes: (r) => r.upcoming?.label ?? "",
  upcomingDate: (r) => day(r.upcoming?.scheduledFor),
  reference: (r) => r.lastReference ?? "",
};

/** The CSV of the list: the same columns, in the same order, as the screen (money as plain rupees, dates as India days). */
export const PAYMENT_CSV_COLUMNS: CsvColumn<PaymentRow>[] = PAYMENT_COLUMN_KEYS.map((k) => ({ header: PAYMENT_HEADER[k], value: CSV_VALUE[k] }));
