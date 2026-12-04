import { FEE_BAND_LABEL, feeBandOfScore } from "../../per-hire-fee.ts";
import { isActiveHire } from "../../hire-status.ts";
import { paysMonthOf } from "../../billing-plan.ts";
import { settledOrders } from "../../refund-accounting.ts";
import type { Offer } from "../../offer.ts";
import { addMoney, consolidateInr, NO_MONEY, type Money } from "../billing/currency.ts";
import type { Heat } from "../heat.ts";
import { payoutHeat } from "../payout-heat.ts";
import { employerSide, orderIdsOf, type EmployerSide } from "../stipend-dues.ts";

/**
 * Billing › Employers › Stipend (owner sketch, 4 Dec 2026): the stipend months companies still owe Findtern on running
 * internships. One figure source: `employerSide` over the company's settled orders, exactly as `hireMoney` does for the
 * money tree, so "Total received" here equals the tree's stipend. Pure: no DB, no React.
 */

export type StipendStatus = "overdue" | "due" | "week" | "upcoming";
export const STIPEND_STATUSES: readonly StipendStatus[] = ["overdue", "due", "week", "upcoming"];
export const STIPEND_STATUS_LABEL: Record<StipendStatus, string> = { overdue: "Overdue", due: "Due today", week: "Due this week", upcoming: "Upcoming" };

/** One company order (any status; refunded ones are settled here, as the tree does). */
export type StipendOrder = { id: string; employerId: string; status: string; amountMinor: number; currency: string; raw: unknown; paidAt: string | null };
export type StipendHire = {
  proposalId: string;
  /** proposals.status: only a running hire ("hired") has a stipend to collect. */
  status: string;
  employerId: string;
  company: string;
  email: string | null;
  phone: string | null;
  candidate: string;
  offer: Offer;
  hiredAt: string | null;
  /** The hire's latest timesheet (by period end), if any. */
  timesheet: { status: string; periodStart: string; periodEnd: string } | null;
};

export type StipendRow = {
  proposalId: string;
  employerId: string;
  company: string;
  email: string | null;
  phone: string | null;
  candidate: string;
  /** Plan name of the band the offer was priced on (Espresso, Cappuccino, Latte); null when it stored no score. */
  band: string | null;
  currency: "INR" | "USD";
  months: number;
  /** Months the company has paid; the next one owed is this + 1. */
  paidMonths: number;
  monthlyMinor: number;
  /** What the company has paid for this hire. */
  receivedMinor: number;
  /** Book value of the engagement. */
  totalMinor: number;
  /** Still to come in. */
  remainingMinor: number;
  nextDueOn: string | null;
  status: StipendStatus;
  heat: Heat;
  lastPaid: { amountMinor: number; currency: string; paidAt: string | null } | null;
  /** "Approved · 1 Nov to 30 Nov", or "None yet". */
  timesheet: string;
};

const DAY = 86_400_000;
const dayNo = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;
const istDay = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** Overdue, today, the next 7 days (today and the 6 after), or later. `today` is the India calendar day. No date: Upcoming. */
export function stipendStatus(nextDueOn: string | null, today: string): StipendStatus {
  if (!nextDueOn || !ISO.test(nextDueOn) || !ISO.test(today)) return "upcoming";
  const left = dayNo(nextDueOn) - dayNo(today);
  return left < 0 ? "overdue" : left === 0 ? "due" : left <= 6 ? "week" : "upcoming";
}

const SHEET_LABEL: Record<string, string> = { draft: "Draft", submitted: "Submitted", approved: "Approved", rejected: "Rejected" };

/** The latest timesheet as one short line: its state and period. */
export function timesheetLine(t: StipendHire["timesheet"]): string {
  if (!t) return "None yet";
  const raw = String(t.status ?? "").toLowerCase();
  const label = SHEET_LABEL[raw] ?? (raw ? raw.charAt(0).toUpperCase() + raw.slice(1).replace(/_/g, " ") : "Unknown");
  const a = istDay(t.periodStart);
  const b = istDay(t.periodEnd);
  return `${label} · ${a === b ? dayLabel(a) : `${dayLabel(a)} to ${dayLabel(b)}`}`;
}

/** The nudge for a company: a fixed title and one line naming the month and day. The hire is paid, so the full name may be used. */
export const STIPEND_NUDGE_TITLE = "Stipend payment due";
export function stipendNudge(r: Pick<StipendRow, "paidMonths" | "candidate" | "nextDueOn">): { title: string; message: string } {
  const month = `Month ${r.paidMonths + 1} for ${r.candidate} is due`;
  const day = r.nextDueOn && ISO.test(r.nextDueOn) ? ` on ${dayLabel(r.nextDueOn)} ${r.nextDueOn.slice(0, 4)}` : "";
  return { title: STIPEND_NUDGE_TITLE, message: `${month}${day}.` };
}

const moneyOf = (minor: number, currency: string): Money => addMoney(NO_MONEY, minor, currency);

/** Does this paid order count as stipend coverage for the hire? The same test `employerSide` counts months with (the post-paid rule for a post-paid hire). */
function pays(o: StipendOrder, proposalId: string, plan: EmployerSide["plan"]): { onlyThis: boolean } | null {
  const { ids, dueIds, mode, purpose } = orderIdsOf(o.raw);
  const covers =
    plan === "postpaid"
      ? paysMonthOf(o.raw, proposalId)
      : ids.includes(proposalId)
        ? mode === "total" || mode === "upfront" || mode === "monthly" || purpose === "employer_monthly_payment"
        : dueIds.includes(proposalId);
  return covers ? { onlyThis: new Set([...ids, ...dueIds]).size === 1 } : null;
}

/**
 * The rows: running internship hires with stipend still to receive, one per hire. `orders` is every order of those
 * companies (the loader passes them all, as the money tree does). Last paid is the latest paid order that covered the
 * hire: its own amount when it paid for this hire alone, else the hire's monthly amount.
 */
export function stipendRows(hires: readonly StipendHire[], orders: readonly StipendOrder[], today: string): StipendRow[] {
  const byEmployer = new Map<string, StipendOrder[]>();
  for (const o of orders) byEmployer.set(o.employerId, [...(byEmployer.get(o.employerId) ?? []), o]);
  const settled = new Map<string, StipendOrder[]>();
  const settledOf = (id: string) => settled.get(id) ?? (settled.set(id, settledOrders(byEmployer.get(id) ?? [])), settled.get(id)!);

  const out: StipendRow[] = [];
  for (const h of hires) {
    if (!isActiveHire(h) || h.offer.fullTime !== null) continue;
    const mine = settledOf(h.employerId);
    const side = employerSide(h.proposalId, h.offer, mine, h.hiredAt);
    if (side.dueMinor <= 0) continue;

    const last = mine
      .filter((o) => String(o.status).toLowerCase() === "paid" && pays(o, h.proposalId, side.plan))
      .sort((a, b) => (b.paidAt ? Date.parse(b.paidAt) : 0) - (a.paidAt ? Date.parse(a.paidAt) : 0))[0];
    const lastPays = last ? pays(last, h.proposalId, side.plan) : null;
    const score = h.offer.candidateScore;
    const band = feeBandOfScore(score);

    out.push({
      proposalId: h.proposalId,
      employerId: h.employerId,
      company: h.company,
      email: h.email,
      phone: h.phone,
      candidate: h.candidate,
      band: band ? FEE_BAND_LABEL[band].plan : null,
      currency: side.currency,
      months: side.months,
      paidMonths: side.paidMonths,
      monthlyMinor: side.monthlyMinor,
      receivedMinor: receivedOf(side),
      totalMinor: side.totalMinor,
      remainingMinor: side.dueMinor,
      nextDueOn: side.nextDueOn,
      status: stipendStatus(side.nextDueOn, today),
      heat: payoutHeat({ open: true, dueDay: side.nextDueOn, amountInrMinor: consolidateInr(moneyOf(side.monthlyMinor, side.currency)).minor }, today)!,
      lastPaid: last && lastPays ? { amountMinor: lastPays.onlyThis ? last.amountMinor : side.monthlyMinor, currency: lastPays.onlyThis ? last.currency : side.currency, paidAt: last.paidAt } : null,
      timesheet: timesheetLine(h.timesheet),
    });
  }
  return out;
}

/** What the company paid for the hire: the money tree's stipend figure. */
export const receivedOf = (side: Pick<EmployerSide, "paidInFull" | "totalMinor" | "monthlyMinor" | "paidMonths">) => (side.paidInFull ? side.totalMinor : side.monthlyMinor * side.paidMonths);

export type StipendSummary = {
  /** Still to come in, ₹ and $ apart. */
  toReceive: Money;
  received: Money;
  counts: Record<StipendStatus, number>;
  total: number;
};

export function stipendSummary(rows: readonly StipendRow[]): StipendSummary {
  let toReceive = NO_MONEY;
  let received = NO_MONEY;
  const counts: Record<StipendStatus, number> = { overdue: 0, due: 0, week: 0, upcoming: 0 };
  for (const r of rows) {
    toReceive = addMoney(toReceive, r.remainingMinor, r.currency);
    received = addMoney(received, r.receivedMinor, r.currency);
    counts[r.status] += 1;
  }
  return { toReceive, received, counts, total: rows.length };
}

/**
 * The CSV, one entry per visible column of the table, in screen order (the Action column has no data). The table builds its
 * columns from these keys and headers, so the file and the screen cannot drift apart.
 */
export const STIPEND_COLUMNS = [
  { key: "company", header: "Employer / company" },
  { key: "heat", header: "Heat" },
  { key: "offer", header: "Offer" },
  { key: "upcoming", header: "Upcoming receipt" },
  { key: "received", header: "Total received" },
  { key: "cycle", header: "Cycle" },
  { key: "status", header: "Status" },
  { key: "last", header: "Last paid" },
  { key: "timesheet", header: "Timesheet" },
  { key: "action", header: "Action" },
] as const;
export type StipendColumnKey = (typeof STIPEND_COLUMNS)[number]["key"];
export const STIPEND_HEADER = Object.fromEntries(STIPEND_COLUMNS.map((c) => [c.key, c.header])) as Record<StipendColumnKey, string>;

const plain = (minor: number, currency: string) => `${currency === "USD" ? "$" : "₹"}${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The cell as plain text, for the CSV. */
export function stipendCsv(r: StipendRow): Record<Exclude<StipendColumnKey, "action">, string> {
  return {
    company: [r.company, r.email, r.phone].filter(Boolean).join(" · "),
    heat: `${r.heat.level} ${r.heat.score}`,
    offer: [r.candidate, r.band].filter(Boolean).join(" · "),
    upcoming: `${plain(r.monthlyMinor, r.currency)} due ${r.nextDueOn ?? "Not set"}`,
    received: plain(r.receivedMinor, r.currency),
    cycle: `${r.months} ${r.months === 1 ? "month" : "months"} / ${plain(r.totalMinor, r.currency)} / ${plain(r.remainingMinor, r.currency)}`,
    status: STIPEND_STATUS_LABEL[r.status],
    last: r.lastPaid ? `${plain(r.lastPaid.amountMinor, r.lastPaid.currency)} on ${r.lastPaid.paidAt ? istDay(r.lastPaid.paidAt) : "unknown date"}` : "",
    timesheet: r.timesheet,
  };
}
