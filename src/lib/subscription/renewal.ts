import { EXPIRING_DAYS, type SubscriptionState } from "../employer-subscription.ts";
import type { QueueRecord } from "../admin/dashboard-queues.types.ts";
import { formatMoney, shortDate } from "../format.ts";
import type { SubscriptionRow } from "./admin-list.ts";

/**
 * Who needs a Findtern Pro renewal chase, in ONE place: the Subscriptions page (the "Renewals due" tab and its tile),
 * the dashboard's "Pro renewals" queue, its sidebar badge and the 30/7-day reminder emails all ask `renewalOf`.
 *
 *  - expiring: still active, 30 days or fewer left (the same 30 as `subscriptionState`'s "expiring").
 *  - lapsed:   ended within the last 30 days and not renewed (a renewal makes it active again, so it drops out).
 * Revoked, never-held and long-expired subscriptions are nobody's to chase here.
 */

const DAY_MS = 86_400_000;
export const RENEWAL_WINDOW_DAYS = EXPIRING_DAYS;
/** Days before the end date a reminder goes out (the tightest window reached wins). */
export const REMINDER_STAGES = [30, 7] as const;
export type ReminderStage = (typeof REMINDER_STAGES)[number];

export type RenewalInfo = { kind: "expiring" | "lapsed"; daysLeft: number | null; daysSinceEnd: number | null; endsAt: string };

export function renewalOf(sub: Pick<SubscriptionState, "status" | "endsAt">, now: Date): RenewalInfo | null {
  const end = sub.endsAt ? Date.parse(sub.endsAt) : NaN;
  if (Number.isNaN(end) || !sub.endsAt) return null;
  const left = end - now.getTime();
  if (sub.status === "expiring" && left > 0 && left <= RENEWAL_WINDOW_DAYS * DAY_MS) {
    return { kind: "expiring", daysLeft: Math.ceil(left / DAY_MS), daysSinceEnd: null, endsAt: sub.endsAt };
  }
  if (sub.status === "expired" && left <= 0 && -left <= RENEWAL_WINDOW_DAYS * DAY_MS) {
    return { kind: "lapsed", daysLeft: null, daysSinceEnd: Math.floor(-left / DAY_MS), endsAt: sub.endsAt };
  }
  return null;
}

/** The reminder due for an expiring subscription (30 days out, then 7), null when none applies. */
export function reminderStage(info: RenewalInfo | null): ReminderStage | null {
  if (!info || info.kind !== "expiring" || info.daysLeft === null) return null;
  const days = info.daysLeft;
  return [...REMINDER_STAGES].reverse().find((s) => days <= s) ?? null;
}

/** One key per employer, end date and stage: a repeat tick is a no-op, and a renewal (a new end date) starts fresh. */
export const renewalKey = (employerId: string, endsAt: string, stage: ReminderStage) => `pro_renewal:${employerId}:${endsAt.slice(0, 10)}:${stage}`;

/** Most urgent first: the earliest end date (a lapsed subscription ended before any expiring one ends), then id so the order is stable. */
export function compareRenewals(a: { endsAt: string; id: string }, b: { endsAt: string; id: string }): number {
  return Date.parse(a.endsAt) - Date.parse(b.endsAt) || a.id.localeCompare(b.id);
}

/** The subscriptions that need a renewal chase, with why: the one list behind the tab, the queue, the badge and the reminders. */
export function renewalRows(rows: readonly SubscriptionRow[], now: Date): { row: SubscriptionRow; info: RenewalInfo }[] {
  return rows
    .flatMap((row) => {
      const info = renewalOf(row, now);
      return info ? [{ row, info }] : [];
    })
    .sort((a, b) => compareRenewals({ endsAt: a.info.endsAt, id: a.row.employerId }, { endsAt: b.info.endsAt, id: b.row.employerId }));
}

const day = (iso: string) => shortDate(new Date(iso), { day: "numeric", month: "short", year: "numeric" });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The dashboard queue row for one subscription. No rupee figure: the fee can be in dollars, and the two are never added. */
export function renewalRecord(row: SubscriptionRow, info: RenewalInfo): QueueRecord {
  const lapsed = info.kind === "lapsed";
  const status = lapsed
    ? info.daysSinceEnd === 0 ? "Ended today" : `Ended ${plural(info.daysSinceEnd ?? 0, "day")} ago`
    : `Ends in ${plural(info.daysLeft ?? 0, "day")}`;
  const fee =
    row.source === "promo" ? "Waived"
    : row.source === "manual" || row.feeExGstMinor === null ? "No payment (manual grant)"
    : formatMoney(row.feeExGstMinor, row.currency ?? "INR", { zeroLabel: false });
  return {
    id: `renewals:${row.employerId}`,
    queue: "renewals",
    title: row.company,
    subtitle: `Findtern Pro · ${lapsed ? "ended" : "ends"} ${shortDate(new Date(info.endsAt), { day: "numeric", month: "short" })}`,
    amountMinorInr: null,
    ageDays: lapsed ? info.daysSinceEnd : null,
    when: info.endsAt,
    href: `/admin/companies/${encodeURIComponent(row.employerId)}`,
    props: [
      { label: "Status", value: status },
      { label: lapsed ? "Ended" : "Ends", value: day(info.endsAt) },
      { label: "Fee paid (ex-GST)", value: fee },
      { label: "Email", value: row.email || "Not given" },
    ],
  };
}

export type PlannedReminder = { employerId: string; company: string; stage: ReminderStage; daysLeft: number; endsAt: string; key: string };

/** Today's reminders: each expiring employer once at its current stage (30 days out, then 7). The send job dedupes on `key`, so a repeat tick or a missed day never double-sends or bursts. */
export function plannedReminders(rows: readonly SubscriptionRow[], now: Date): PlannedReminder[] {
  return renewalRows(rows, now).flatMap(({ row, info }) => {
    const stage = reminderStage(info);
    return stage && info.daysLeft !== null ? [{ employerId: row.employerId, company: row.company, stage, daysLeft: info.daysLeft, endsAt: info.endsAt, key: renewalKey(row.employerId, info.endsAt, stage) }] : [];
  });
}
