import { collegeBalanceFrom, payoutBreakdown, type BreakdownLine, type WalletEntry } from "../../college/balance.ts";
import type { GstSplit } from "../../gst.ts";
import { collegeLedgerRows, type CollegeBatchInput, type CollegeOrderInput } from "../college-orders.ts";
import type { CollegePayoutRow } from "../college-payouts.ts";
import { gstOf } from "../gst-split.ts";
import { promoAudit } from "../payment-audit.ts";
import { financeHref } from "./contract.ts";

/**
 * Finance > Colleges: the three views' rows (seat orders, completion bonuses, rollover and withdrawal requests), the
 * pill counts, the admin withdrawal notice and the settlement voucher input. Pure (no DB): `colleges-load.ts` reads the
 * rows and calls these, so a pill's count and the list it opens come from one filter. Everything is paise, INR only.
 */

export type RowState = "pending" | "completed" | "other";
type Listed = { state: RowState; collegeId: string; collegeName: string; search: string };
export type ListFilter = { status?: string; college?: string; q?: string };

/** The rows a view shows for these filters; `status` is the pill (pending | completed), `college` an id, `q` free text. */
export function filterRows<T extends Listed>(rows: T[], f: ListFilter): T[] {
  const words = (f.q ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => (!f.status || r.state === f.status) && (!f.college || r.collegeId === f.college) && words.every((w) => r.search.includes(w)));
}

/** Each pill's count = the length of the list that pill opens (same filter, only the status differs). */
export function pillCounts<T extends Listed>(rows: T[], f: ListFilter): { all: number; pending: number; completed: number } {
  const n = (status?: string) => filterRows(rows, { ...f, status }).length;
  return { all: n(), pending: n("pending"), completed: n("completed") };
}

// ---- Seat orders --------------------------------------------------------------------------------------------------

type CollegeFacts = CollegeOrderInput["college"];

export type CollegeOrderView = Listed & {
  id: string;
  createdAt: string | null;
  paidAt: string | null;
  invoiceNumber: string | null;
  /** The fee paid (paid orders), or still pending (open orders), GST included. */
  feePaidMinor: number;
  pendingMinor: number;
  seatsBought: number;
  seatsIssued: number;
  seatsRedeemed: number;
  /** GST inside the amount, split by the college's state (Rajasthan: CGST + SGST, other states: IGST). */
  gst: GstSplit;
  /** The college's code and how many of its student codes were handed out but not used. */
  codeAudit: { codeLabel: string | null; issued: number; redeemed: number; unredeemed: number };
  /** Seats on the order (paid or not), and the seat batch its tax invoice is filed under. */
  seats: number;
  invoiceBatchId: string | null;
};

export function collegeOrderViews(input: {
  batches: CollegeBatchInput[];
  orders: CollegeOrderInput["order"][];
  colleges: Map<string, CollegeFacts>;
  codes: Map<string, { code: string }>;
}): CollegeOrderView[] {
  const orderById = new Map(input.orders.map((o) => [o.id, o]));
  return collegeLedgerRows({ batches: input.batches, orders: input.orders, college: (id) => input.colleges.get(id) }).map((r) => {
    const o = orderById.get(r.orderId);
    const paid = r.status === "paid";
    const pending = r.status === "created";
    const issued = o?.issuedCount ?? 0;
    const redeemed = o?.redeemedCount ?? 0;
    return {
      id: r.id,
      collegeId: r.partyId,
      collegeName: r.partyName,
      state: paid ? "completed" : pending ? "pending" : "other",
      search: `${r.partyName} ${r.invoiceNumber ?? ""} ${r.paymentId ?? ""}`.toLowerCase(),
      createdAt: r.createdAt,
      paidAt: r.paidAt ?? null,
      invoiceNumber: r.invoiceNumber ?? null,
      feePaidMinor: paid ? r.amountMinor : 0,
      pendingMinor: pending ? r.amountMinor : 0,
      seatsBought: paid ? r.seats ?? 0 : 0,
      seatsIssued: issued,
      seatsRedeemed: redeemed,
      gst: gstOf(r.amountMinor, "INR", { ...r.buyer, country: "India" }),
      codeAudit: {
        codeLabel: promoAudit({ code: input.codes.get(r.partyId)?.code ?? null, discountMinor: 0, amountMinor: r.amountMinor, collegePromo: true }).codeLabel,
        issued, redeemed, unredeemed: issued - redeemed,
      },
      seats: r.seats ?? 0,
      invoiceBatchId: r.invoiceBatchId ?? null,
    };
  });
}

// ---- Completion bonuses -------------------------------------------------------------------------------------------

export type BonusRow = Listed & {
  id: string;
  internId: string | null;
  internName: string;
  role: string | null;
  completedAt: Date;
  bonusMinor: number;
  status: "In balance" | "Partly paid out" | "Paid out or rolled over";
};

export type CollegeBonusTotals = {
  collegeId: string;
  collegeName: string;
  earnedMinor: number;
  withdrawnMinor: number;
  rolledOverMinor: number;
  balanceMinor: number;
  owesFindternMinor: number;
  netMinor: number;
};

/**
 * Every completed intern's bonus per college, newest first, and each college's totals (the same arithmetic as the
 * college's own ledger, `collegeBalanceFrom`). What was withdrawn or rolled over is taken to have used the oldest bonuses
 * first, the rule `payoutBreakdown` uses, so a bonus is "In balance", "Partly paid out" or fully used.
 */
export function bonusRows(colleges: { collegeId: string; collegeName: string; entries: WalletEntry[]; owesFindternMinor: number }[]): { rows: BonusRow[]; totals: CollegeBonusTotals[] } {
  const rows: BonusRow[] = [];
  const totals: CollegeBonusTotals[] = [];
  for (const c of colleges) {
    const b = collegeBalanceFrom({ entries: c.entries, owesFindternMinor: c.owesFindternMinor, per: Math.max(1, c.entries.length) });
    totals.push({ collegeId: c.collegeId, collegeName: c.collegeName, earnedMinor: b.accruedMinor, withdrawnMinor: b.withdrawnMinor, rolledOverMinor: b.rolledOverMinor, balanceMinor: b.netMinor, owesFindternMinor: b.owesFindternMinor, netMinor: b.netAfterOwesMinor });
    let used = c.entries.reduce((s, e) => s + (e.amountMinor < 0 ? -e.amountMinor : 0), 0);
    const credits = c.entries.filter((e) => e.amountMinor > 0 && (e.kind === "incentive" || e.kind === "adjustment")).sort((a, z) => (a.completedAt ?? a.at).getTime() - (z.completedAt ?? z.at).getTime());
    for (const e of credits) {
      const skip = Math.min(used, e.amountMinor);
      used -= skip;
      if (e.kind !== "incentive") continue;
      const internName = e.internName || "Student";
      rows.push({
        id: e.id, collegeId: c.collegeId, collegeName: c.collegeName, internId: e.internId, internName, role: e.role,
        completedAt: e.completedAt ?? e.at, bonusMinor: e.amountMinor,
        status: skip === 0 ? "In balance" : skip < e.amountMinor ? "Partly paid out" : "Paid out or rolled over",
        state: skip === e.amountMinor ? "completed" : "pending",
        search: `${c.collegeName} ${internName}`.toLowerCase(),
      });
    }
  }
  rows.sort((a, z) => z.completedAt.getTime() - a.completedAt.getTime());
  return { rows, totals };
}

// ---- Rollover and withdrawal requests -----------------------------------------------------------------------------

export type RequestRow = Listed & {
  id: string;
  kind: "withdrawal" | "rollover";
  amountMinor: number;
  /** college_payouts.status (requested | paid | rejected | failed); a rollover is always "done". */
  status: string;
  referenceId: string | null;
  notes: string | null;
  requestedAt: Date;
  paidAt: Date | null;
  /** The interns whose bonuses the amount is made of; lines sum to the amount. */
  lines: BreakdownLine[];
};

/**
 * Withdrawals (college_payouts) and rollovers (wallet entries of kind rollover), newest first, each with its per-intern
 * breakdown computed from what the wallet held when it was asked for.
 */
export function requestRows(input: { payouts: CollegePayoutRow[]; entries: Map<string, WalletEntry[]>; names?: Map<string, string> }): RequestRow[] {
  const before = (collegeId: string, at: Date) => (input.entries.get(collegeId) ?? []).filter((e) => e.at.getTime() < at.getTime());
  const rows: RequestRow[] = input.payouts.map((p) => ({
    id: p.id, kind: "withdrawal", collegeId: p.collegeId, collegeName: p.collegeName, amountMinor: p.amountMinor, status: p.status,
    state: p.status === "requested" ? "pending" : p.status === "paid" ? "completed" : "other",
    search: `${p.collegeName} ${p.referenceId ?? ""}`.toLowerCase(),
    referenceId: p.referenceId, notes: p.notes, requestedAt: p.createdAt ?? new Date(0), paidAt: p.paidAt,
    lines: payoutBreakdown({ entries: before(p.collegeId, p.createdAt ?? new Date()), amountMinor: p.amountMinor }),
  }));
  const names = new Map([...input.payouts.map((p): [string, string] => [p.collegeId, p.collegeName]), ...(input.names ?? [])]);
  for (const [collegeId, entries] of input.entries) {
    for (const e of entries) {
      if (e.kind !== "rollover") continue;
      const collegeName = names.get(collegeId) ?? "College";
      rows.push({
        id: e.id, kind: "rollover", collegeId, collegeName, amountMinor: -e.amountMinor, status: "done", state: "completed",
        search: `${collegeName} rollover`.toLowerCase(), referenceId: null, notes: null, requestedAt: e.at, paidAt: e.at,
        lines: payoutBreakdown({ entries: before(collegeId, e.at), amountMinor: -e.amountMinor }),
      });
    }
  }
  return rows.sort((a, z) => z.requestedAt.getTime() - a.requestedAt.getTime());
}

// ---- Admin notice and voucher -------------------------------------------------------------------------------------

export const WITHDRAWAL_NOTICE_TYPE = "college_withdrawal_requested";
const NOTICE_LINES = 50; // keeps the notification row small; the requests view shows every line

const rupees = (minor: number) => `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The in-app notification an admin gets when a college asks to withdraw. One per request (`dedupeKey`). */
export function withdrawalNotice(r: Pick<RequestRow, "id" | "collegeId" | "collegeName" | "amountMinor" | "requestedAt" | "lines">) {
  return {
    type: WITHDRAWAL_NOTICE_TYPE,
    title: `${r.collegeName} asked to withdraw ${rupees(r.amountMinor)}`,
    message: `${r.collegeName} has requested a withdrawal of ${rupees(r.amountMinor)} from completion bonuses (${r.lines.length} line${r.lines.length === 1 ? "" : "s"}).`,
    dedupeKey: `college-withdrawal:${r.id}`,
    data: {
      link: financeHref("colleges", { view: "requests" }),
      payoutId: r.id,
      collegeId: r.collegeId,
      amountMinor: r.amountMinor,
      requestedAt: r.requestedAt.toISOString(),
      lines: r.lines.slice(0, NOTICE_LINES).map((l) => ({ internId: l.internId, internName: l.name, bonusMinor: l.bonusMinor, allocatedMinor: l.allocatedMinor, completedAt: l.completedAt.toISOString() })),
      moreLines: Math.max(0, r.lines.length - NOTICE_LINES),
    },
  };
}

export type CollegeBankFacts = CollegeFacts & { bankAccountName: string | null; bankName: string | null; bankAccountNumber: string | null; bankIfsc: string | null };

/** What the settlement voucher PDF needs. The account number is cut to its last four digits. */
export function collegeVoucher(r: RequestRow, college: CollegeBankFacts) {
  const n = college.bankAccountNumber ?? "";
  return {
    payoutId: r.id,
    kind: r.kind,
    status: r.status,
    amountMinor: r.amountMinor,
    requestedAt: r.requestedAt,
    paidAt: r.paidAt,
    referenceId: r.referenceId,
    notes: r.notes,
    college: { id: r.collegeId, name: college.name, gstin: college.gstin, city: college.city, state: college.state },
    bank: { accountName: college.bankAccountName, bankName: college.bankName, accountLast4: n ? n.slice(-4) : null, ifsc: college.bankIfsc },
    lines: r.lines,
  };
}
export type CollegeVoucherInput = ReturnType<typeof collegeVoucher>;
