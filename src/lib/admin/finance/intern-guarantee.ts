import { formatDate, formatMoney } from "../../format.ts";
import { GUARANTEE_REFUND_LABEL } from "../../guarantee-refund.ts";
import type { CsvColumn } from "../csv.ts";
import { guaranteeView, parseCandidateFilters, type CandidateFilters, type GuaranteeViewRow } from "./candidates.ts";

/**
 * Billing & payments › Intern › Guaranteed internship, pure (no DB, no React): the views by status, the summary strip, the
 * finding and the CSV columns over `GuaranteeViewRow` (candidates.ts, which in turn is the one guaranteeRefund answer).
 * The page, its tab counts, its strip and the export all read this, so they cannot disagree.
 */

export type GuaranteeFilters = Pick<CandidateFilters, "status" | "q">;
export const parseGuaranteeFilters = (params: Record<string, string | undefined>): GuaranteeFilters => {
  const { q, status } = parseCandidateFilters({ q: params.q, status: params.status });
  return status ? { q, status } : { q };
};

const EVERY_ROW = { offset: 0, perPage: Number.MAX_SAFE_INTEGER };

export type GuaranteeStrip = {
  /** Students in the list. */
  students: number;
  /** Of those, students the guarantee covers (everyone but the not eligible). */
  covered: number;
  /** Window closed, refund owed: due or overdue. */
  due: { count: number; minor: number };
  /** Window still running: owed if no placement comes. */
  upcoming: { count: number; minor: number };
  /** Fully refunded: what the student paid. */
  refunded: { count: number; minor: number };
};

export function guaranteeStrip(rows: readonly GuaranteeViewRow[]): GuaranteeStrip {
  const sum = (pick: (r: GuaranteeViewRow) => boolean, minor: (r: GuaranteeViewRow) => number) => {
    const hit = rows.filter(pick);
    return { count: hit.length, minor: hit.reduce((n, r) => n + minor(r), 0) };
  };
  return {
    students: rows.length,
    covered: rows.filter((r) => r.guaranteeStatus !== "not_eligible").length,
    due: sum((r) => r.guaranteeStatus === "due" || r.guaranteeStatus === "overdue", (r) => r.refundableMinor),
    upcoming: sum((r) => r.guaranteeStatus === "running", (r) => r.refundableMinor),
    refunded: sum((r) => r.guaranteeStatus === "refunded", (r) => r.paidMinor),
  };
}

export type GuaranteeScreen = {
  /** The rows of the chosen view under the search. */
  rows: GuaranteeViewRow[];
  /** Each tab's size under the same search: the number of rows it opens. */
  counts: { all: number; due: number; pending: number; completed: number };
  /** Over the searched rows of every view, so the four figures stay a whole picture while the tabs switch. */
  strip: GuaranteeStrip;
};

export function guaranteeScreen(rows: readonly GuaranteeViewRow[], f: GuaranteeFilters): GuaranteeScreen {
  const searched = guaranteeView(rows, { q: f.q }, EVERY_ROW);
  const status = searched.summary.pills.status ?? {};
  return {
    rows: guaranteeView(rows, f, EVERY_ROW).rows,
    counts: { all: searched.total, due: status.due ?? 0, pending: status.pending ?? 0, completed: status.completed ?? 0 },
    strip: guaranteeStrip(searched.rows),
  };
}

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The one finding under the title: what is due now. */
export function guaranteeFinding(rows: readonly GuaranteeViewRow[]): string {
  const s = guaranteeStrip(rows);
  if (s.covered === 0) return "No students covered yet";
  if (s.due.count > 0) return `${plural(s.due.count, "refund", "refunds")} due now · ${inr(s.due.minor)}`;
  return s.upcoming.count > 0 ? `No refunds due now · ${s.upcoming.count} coming up, ${inr(s.upcoming.minor)}` : "No refunds due now";
}

const refundDate = (r: GuaranteeViewRow) => (r.guaranteeStatus === "not_eligible" || !r.eligibleOn ? "" : formatDate(`${r.eligibleOn}T06:00:00Z`));
export const guaranteeStatusLabel = (r: GuaranteeViewRow) => GUARANTEE_REFUND_LABEL[r.guaranteeStatus];

export type GuaranteeColumnKey = "student" | "email" | "paid" | "refundable" | "eligible" | "stands" | "status";
/** The screen and the CSV read this one list; a blank is a student the guarantee does not apply to. */
export const GUARANTEE_COLUMNS: { key: GuaranteeColumnKey; header: string; numeric?: boolean; text: (r: GuaranteeViewRow) => string }[] = [
  { key: "student", header: "Student", text: (r) => r.internName },
  { key: "email", header: "Email", text: (r) => r.email },
  { key: "paid", header: "Paid", numeric: true, text: (r) => inr(r.paidMinor) },
  { key: "refundable", header: "Refundable", numeric: true, text: (r) => (r.guaranteeStatus === "not_eligible" ? "" : inr(r.refundableMinor)) },
  { key: "eligible", header: "Eligible on", text: refundDate },
  { key: "stands", header: "Where it stands", text: (r) => r.text },
  { key: "status", header: "Status", text: guaranteeStatusLabel },
];
export const GUARANTEE_CSV_COLUMNS: CsvColumn<GuaranteeViewRow>[] = GUARANTEE_COLUMNS.map((c) => ({ header: c.header, value: c.text }));
