import type { Money } from "./billing/currency.ts";
/**
 * The contract between the dashboard's data loader (lib/admin/dashboard-queues.ts)
 * and its triage UI (components/admin/triage/*). Plain serialisable data only:
 * it crosses from a server component into client components.
 */

/** Same keys and order as the rail and the old task list: money first, then meetings, then scores, then the rest. */
export type QueueKey = "calendar" | "payouts" | "surplus" | "nolink" | "unscored" | "messages" | "accepted" | "sheets" | "renewals";

export type QueueRecord = {
  /** Stable React key and selection id: unique across all groups, e.g. "payouts:<payoutId>". */
  id: string;
  queue: QueueKey;
  /** The person or company, e.g. "Ira Zugwwsv". */
  title: string;
  /** One line of context, e.g. "Brightwell US · October stipend". */
  subtitle: string;
  /** Rupees at stake in minor units (paise), converted to INR; null when the record is not money. */
  amountMinorInr: number | null;
  /** The same amount in its own currency, for display (never converted); `amountMinorInr` is for ordering only. */
  amount?: { minor: number; currency: string } | null;
  /** Whole days since the item became actionable (due date passed, offer accepted, signup finished); null when unknown. */
  ageDays: number | null;
  /** ISO timestamp the row is about (an interview slot, a due date); null when none. */
  when: string | null;
  /** The record's own page in the admin, where the work is finished. */
  href: string;
  /** 3 to 6 properties for the peek pane, already formatted for display. */
  props: { label: string; value: string }[];
  /** Only for queue "payouts": lets the peek pane embed the existing PayoutEditor (inline "mark paid + bank reference"). */
  payout?: { id: string; internId: string; status: string; reference: string | null; note: string | null };
};

export type QueueGroup = {
  key: QueueKey;
  /** Plural, display-ready, with the count NOT included, e.g. "Stipend payouts due". */
  label: string;
  /** Why it matters, one sentence (reuse the existing task copy). */
  detail: string;
  /** The true total in the queue (may exceed records.length). */
  count: number;
  /** Of which added in the last 7 days, when the queue can tell; else 0. */
  fresh: number;
  /** A state rather than a queue (the calendar flag): the label reads on its own without the figure. */
  flag?: boolean;
  /** Where the whole queue lives, for "See all N". */
  moreHref: string;
  moreLabel: string;
  /** The first (most urgent) records, at most 6. */
  records: QueueRecord[];
  /** This queue's query failed: count 0 and records [] are "unknown", never "all clear"; the UI shows a retry line instead. */
  error?: boolean;
};

/** Every figure keeps rupees and dollars apart (owner, 1 Dec 2026): a tile shows "₹x + $y", never one summed number. */
export type MoneyStuck = {
  /** Offer value of accepted offers still awaiting employer payment, per currency (minor units). */
  owedByEmployers: Money;
  employerOfferCount: number;
  /** Pending stipend payouts due now or within 3 days, per currency (minor units). */
  dueToInterns: Money;
  payoutCount: number;
  /** Collected in the last 7 India days NET of refunds made in the same window (gross - refunded), the dashboard's headline. */
  collectedWeek: Money;
  /** The gross part: money received in the window. */
  collectedGrossWeek: Money;
  /** The refunds made in the window. */
  refundedWeek: Money;
};

export type DashboardQueues = {
  groups: QueueGroup[];
  money: MoneyStuck;
  /** Sum of group counts that are queues (not flags) plus active flags, same rule as attentionTotal in lib/admin/dashboard. */
  total: number;
  fresh: number;
};
