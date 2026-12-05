import type { WalletEntry } from "../../college/balance.ts";
import type { CollegeOrderView } from "./colleges.ts";
import { documentHref } from "./documents.ts";

/**
 * Billing › College (owner notebook, 5 Dec 2026): the summary bar, and the rows of its three tabs (Invoices, College
 * Bonus, College Bonus Withdrawals). Pure: `college-billing-load.ts` reads the DB and calls these, so the tiles, the
 * tables and the payment route agree. Money is paise, INR only.
 *
 * The eligible bonus is the college wallet's balance (bonuses earned, less what was paid out or rolled over), the same
 * sum the college sees and the same one the payment route checks under the wallet lock.
 */

// ---- Summary bar ----------------------------------------------------------------------------------------------------

export type CollegeBillingSummary = {
  colleges: number;
  paidMinor: number;
  pendingMinor: number;
  seatsPurchased: number;
  /** Every candidate on the platform, and how many of them are linked to a college. */
  candidates: number;
  collegeCandidates: number;
};

export function collegeBillingSummary(input: { colleges: number; invoices: readonly InvoiceRow[]; candidates: number; collegeCandidates: number }): CollegeBillingSummary {
  let paidMinor = 0, pendingMinor = 0, seatsPurchased = 0;
  for (const r of input.invoices) {
    if (r.state === "paid") { paidMinor += r.totalMinor; seatsPurchased += r.seatsPurchased; }
    else if (r.state === "pending") pendingMinor += r.totalMinor;
  }
  return { colleges: input.colleges, paidMinor, pendingMinor, seatsPurchased, candidates: input.candidates, collegeCandidates: input.collegeCandidates };
}

// ---- Invoices -------------------------------------------------------------------------------------------------------

export type InvoiceRow = {
  id: string;
  collegeId: string;
  collegeName: string;
  collegeCode: string | null;
  state: "paid" | "pending" | "other";
  seatsPurchased: number;
  seatsUsed: number;
  /** Price per seat before GST (price ÷ seats); null with no seats. */
  rateMinor: number | null;
  /** Before GST. */
  priceMinor: number;
  gstType: "CGST + SGST" | "IGST" | null;
  gstMinor: number;
  /** With GST: what was paid, or what is still to pay on a pending order. */
  totalMinor: number;
  invoiceNumber: string | null;
  /** The invoice date: when it was paid (numbered at payment), else when the order was made. */
  date: string | null;
  /** The tax invoice document; null until the order is paid and numbered. */
  docHref: string | null;
};

export function invoiceRows(views: readonly CollegeOrderView[]): InvoiceRow[] {
  return views.map((v) => {
    const paid = v.state === "completed";
    const totalMinor = paid ? v.feePaidMinor : v.pendingMinor;
    const seats = v.seats;
    const split = v.gst.igstMinor ? "IGST" : v.gst.cgstMinor || v.gst.sgstMinor ? "CGST + SGST" : null;
    const gstMinor = v.gst.igstMinor + v.gst.cgstMinor + v.gst.sgstMinor;
    const priceMinor = v.gst.baseMinor;
    return {
      id: v.id,
      collegeId: v.collegeId,
      collegeName: v.collegeName,
      collegeCode: v.codeAudit.codeLabel,
      state: paid ? "paid" : v.state === "pending" ? "pending" : "other",
      seatsPurchased: seats,
      seatsUsed: v.seatsRedeemed,
      rateMinor: seats > 0 ? Math.round(priceMinor / seats) : null,
      priceMinor,
      gstType: split,
      gstMinor,
      totalMinor,
      invoiceNumber: v.invoiceNumber,
      date: paid ? (v.paidAt ?? v.createdAt) : v.createdAt,
      docHref: paid && v.invoiceNumber && v.invoiceBatchId ? documentHref("invoice", v.invoiceBatchId, "college") : null,
    };
  });
}

// ---- College Bonus --------------------------------------------------------------------------------------------------

export type Completion = { role: string | null; completedAt: string; bonusMinor: number };
export type BonusCandidate = { internId: string | null; name: string; bandId: string | null; bonusMinor: number; completions: Completion[] };

export type BonusCollegeRow = {
  collegeId: string;
  collegeName: string;
  /** Seat fees the college paid (GST included), and the seats it bought. */
  paidMinor: number;
  seats: number;
  /** Everything the college earned, and what is left to pay out (the wallet balance). */
  earnedMinor: number;
  eligibleMinor: number;
  paidOutMinor: number;
  rolledOverMinor: number;
  /** Every candidate whose completion earned the college a bonus, most bonus first. */
  candidates: BonusCandidate[];
  /** The withdrawal the college's TPO asked for and is still waiting; null when none. */
  request: { id: string; amountMinor: number; requestedAt: string } | null;
};

type PayoutFact = { id: string; collegeId: string; amountMinor: number; status: string; requestedBy: string | null; referenceId: string | null; notes: string | null; paidAt: Date | null; createdAt: Date | null };

export function bonusCollegeRows(input: {
  colleges: readonly { id: string; name: string }[];
  entries: ReadonlyMap<string, readonly WalletEntry[]>;
  invoices: readonly InvoiceRow[];
  payouts: readonly PayoutFact[];
}): BonusCollegeRow[] {
  return input.colleges.map((c) => {
    const entries = input.entries.get(c.id) ?? [];
    let earnedMinor = 0, paidOutMinor = 0, rolledOverMinor = 0, balance = 0;
    const byIntern = new Map<string, BonusCandidate>();
    for (const e of entries) {
      balance += e.amountMinor;
      if (e.kind === "payout") paidOutMinor -= e.amountMinor;
      else if (e.kind === "rollover") rolledOverMinor -= e.amountMinor;
      else if (e.amountMinor > 0) earnedMinor += e.amountMinor;
      if (e.kind !== "incentive") continue;
      const key = e.internId ?? `entry:${e.id}`;
      const cand = byIntern.get(key) ?? { internId: e.internId, name: e.internName || "Student", bandId: e.bandId, bonusMinor: 0, completions: [] };
      cand.bonusMinor += e.amountMinor;
      cand.bandId = e.bandId ?? cand.bandId;
      cand.completions.push({ role: e.role, completedAt: (e.completedAt ?? e.at).toISOString(), bonusMinor: e.amountMinor });
      byIntern.set(key, cand);
    }
    const mine = input.invoices.filter((r) => r.collegeId === c.id && r.state === "paid");
    const open = input.payouts.find((p) => p.collegeId === c.id && p.status === "requested");
    const candidates = [...byIntern.values()]
      .map((x) => ({ ...x, completions: x.completions.sort((a, z) => z.completedAt.localeCompare(a.completedAt)) }))
      .sort((a, z) => z.bonusMinor - a.bonusMinor || a.name.localeCompare(z.name));
    return {
      collegeId: c.id,
      collegeName: c.name,
      paidMinor: mine.reduce((s, r) => s + r.totalMinor, 0),
      seats: mine.reduce((s, r) => s + r.seatsPurchased, 0),
      earnedMinor,
      eligibleMinor: Math.max(0, balance),
      paidOutMinor,
      rolledOverMinor,
      candidates,
      request: open ? { id: open.id, amountMinor: open.amountMinor, requestedAt: (open.createdAt ?? new Date(0)).toISOString() } : null,
    };
  });
}

/** Log bonus payment: why this amount cannot be paid, or null. 0 < amount ≤ eligible, whole paise. */
export function bonusPaymentProblem(amountMinor: number, eligibleMinor: number): string | null {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) return "Enter an amount above zero.";
  if (amountMinor > eligibleMinor) return `At most ₹${(eligibleMinor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}, the eligible bonus.`;
  return null;
}

// ---- College Bonus Withdrawals --------------------------------------------------------------------------------------

export type WithdrawalRow = {
  id: string;
  collegeId: string;
  collegeName: string;
  amountMinor: number;
  /** The bonus left right after this payment (the wallet just after its debit); null until it is paid. */
  remainingMinor: number | null;
  /** When the TPO asked; null when Findtern paid without a request. */
  requestedAt: string | null;
  paidAt: string | null;
  referenceId: string | null;
  status: "paid" | "requested" | "rejected" | "failed";
  notes: string | null;
};

/** Every bonus withdrawal (college_payouts), newest first. A payment logged without a request has no requested date. */
export function withdrawalRows(input: { payouts: readonly PayoutFact[]; names: ReadonlyMap<string, string>; entries: ReadonlyMap<string, readonly WalletEntry[]> }): WithdrawalRow[] {
  return input.payouts
    .map((p) => {
      const entries = input.entries.get(p.collegeId) ?? [];
      const debit = entries.find((e) => e.kind === "payout" && e.payoutId === p.id);
      // Entries up to and including this payment's debit (same instant: by id order the debit is included once).
      const remainingMinor = debit ? entries.filter((e) => e.at.getTime() < debit.at.getTime() || e.id === debit.id).reduce((s, e) => s + e.amountMinor, 0) : null;
      const status = (["paid", "requested", "rejected", "failed"] as const).find((s) => s === p.status) ?? "failed";
      return {
        id: p.id,
        collegeId: p.collegeId,
        collegeName: input.names.get(p.collegeId) ?? "College",
        amountMinor: p.amountMinor,
        remainingMinor: status === "paid" ? remainingMinor : null,
        requestedAt: p.requestedBy ? (p.createdAt ?? new Date(0)).toISOString() : null,
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        referenceId: p.referenceId,
        status,
        notes: p.notes,
      };
    })
    .sort((a, z) => (z.paidAt ?? z.requestedAt ?? "").localeCompare(a.paidAt ?? a.requestedAt ?? ""));
}

// ---- Filters (each pill's count is the length of the list it opens, the other filters kept) -------------------------

const istDay = (iso: string | null) => (iso ? new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10) : "");

export type InvoiceFilter = { status: "" | "paid" | "pending"; college: string; from: string; to: string };
export const NO_INVOICE_FILTER: InvoiceFilter = { status: "", college: "", from: "", to: "" };
export function filterCollegeInvoices(rows: readonly InvoiceRow[], f: InvoiceFilter): InvoiceRow[] {
  return rows.filter((r) => {
    if (f.status && r.state !== f.status) return false;
    if (f.college && r.collegeId !== f.college) return false;
    const d = istDay(r.date);
    if (f.from && (!d || d < f.from)) return false;
    if (f.to && (!d || d > f.to)) return false;
    return true;
  });
}
export const invoiceStatusCounts = (rows: readonly InvoiceRow[], f: InvoiceFilter) => ({
  "": filterCollegeInvoices(rows, { ...f, status: "" }).length,
  paid: filterCollegeInvoices(rows, { ...f, status: "paid" }).length,
  pending: filterCollegeInvoices(rows, { ...f, status: "pending" }).length,
});

export type BonusFilter = { request: "" | "requested" | "none"; balance: "" | "due" | "nil"; college: string };
export const NO_BONUS_FILTER: BonusFilter = { request: "", balance: "", college: "" };
export function filterBonusRows(rows: readonly BonusCollegeRow[], f: BonusFilter): BonusCollegeRow[] {
  return rows.filter(
    (r) =>
      (!f.college || r.collegeId === f.college) &&
      (!f.request || (f.request === "requested" ? r.request !== null : r.request === null)) &&
      (!f.balance || (f.balance === "due" ? r.eligibleMinor > 0 : r.eligibleMinor === 0)),
  );
}
export const bonusCounts = (rows: readonly BonusCollegeRow[], f: BonusFilter) => ({
  request: { "": filterBonusRows(rows, { ...f, request: "" }).length, requested: filterBonusRows(rows, { ...f, request: "requested" }).length, none: filterBonusRows(rows, { ...f, request: "none" }).length },
  balance: { "": filterBonusRows(rows, { ...f, balance: "" }).length, due: filterBonusRows(rows, { ...f, balance: "due" }).length, nil: filterBonusRows(rows, { ...f, balance: "nil" }).length },
});

export type WithdrawalFilter = { status: "" | WithdrawalRow["status"]; college: string };
export const NO_WITHDRAWAL_FILTER: WithdrawalFilter = { status: "", college: "" };
export const filterWithdrawals = (rows: readonly WithdrawalRow[], f: WithdrawalFilter): WithdrawalRow[] => rows.filter((r) => (!f.status || r.status === f.status) && (!f.college || r.collegeId === f.college));
export const withdrawalCounts = (rows: readonly WithdrawalRow[], f: WithdrawalFilter) =>
  Object.fromEntries((["", "paid", "requested", "rejected", "failed"] as const).map((s) => [s, filterWithdrawals(rows, { ...f, status: s }).length])) as Record<"" | WithdrawalRow["status"], number>;
