/**
 * Master data follow-ups: Call 1 and Call 2 per student or employer (owner, 29 Nov: nudges are not a follow-up, and
 * colleges have none). Manual ticks, logged in admin_follow_ups (migration 0058). Each save inserts one row
 * (call_1 | call_2 | call_1_undone | call_2_undone); the newest row per call (by save time) wins, so re-saving a ticked
 * call edits its note and date. The call's date is called_at (migration 0059; NULL = the save time). Call 2 only after
 * Call 1, and Call 1 cannot be undone while Call 2 is ticked.
 * Pure, so the route, the page and the tests share these rules.
 */

export const FOLLOW_UP_TARGETS = ["student", "employer"] as const;
export type FollowUpTarget = (typeof FOLLOW_UP_TARGETS)[number];

export const CALL_STATUSES = ["call_1", "call_2", "call_1_undone", "call_2_undone"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export type CallNo = 1 | 2;

export const FOLLOW_UP_NOTE_MAX = 2000;

/** A ticked call: the day it happened (called_at, else the save time), who saved it, and its note. */
export type CallMark = { at: string; by: string | null; note: string | null };
export type FollowUp = { call1: CallMark | null; call2: CallMark | null };
export const NO_FOLLOW_UP: FollowUp = { call1: null, call2: null };

export const statusOf = (call: CallNo, done: boolean): CallStatus => (done ? `call_${call}` : `call_${call}_undone`);
export const isCallStatus = (v: unknown): v is CallStatus => typeof v === "string" && (CALL_STATUSES as readonly string[]).includes(v);

export type LogRow = { targetId: string; status: string; note: string | null; createdAt: Date | string; calledAt?: Date | string | null; by?: string | null };

/** Each call's current mark from its log rows (any order): the newest row for that call wins; an undo clears it. */
export function callsOf(rows: Omit<LogRow, "targetId">[]): { call1: CallMark | null; call2: CallMark | null } {
  const newest: Partial<Record<CallNo, { at: string; row: Omit<LogRow, "targetId"> }>> = {};
  for (const r of rows) {
    if (!isCallStatus(r.status)) continue;
    const n: CallNo = r.status.startsWith("call_1") ? 1 : 2;
    const at = new Date(r.createdAt).toISOString();
    const cur = newest[n];
    if (!cur || cur.at < at) newest[n] = { at, row: r };
  }
  const mark = (n: CallNo): CallMark | null => {
    const x = newest[n];
    return x && x.row.status === `call_${n}` ? { at: x.row.calledAt ? new Date(x.row.calledAt).toISOString() : x.at, by: x.row.by ?? null, note: x.row.note } : null;
  };
  return { call1: mark(1), call2: mark(2) };
}

/** Calls per target from a log of many targets. */
export function callsByTarget(rows: LogRow[]): Map<string, { call1: CallMark | null; call2: CallMark | null }> {
  const by = Map.groupBy(rows, (r) => r.targetId);
  return new Map([...by].map(([id, rs]) => [id, callsOf(rs)]));
}

/** The record's two calls (none when it has no log rows). */
export function followUpOf(calls: { call1: CallMark | null; call2: CallMark | null } | undefined): FollowUp {
  return { call1: calls?.call1 ?? null, call2: calls?.call2 ?? null };
}

/** "2026-11-29": the India-time calendar day of an instant. */
export const istDay = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
export const CALL_DATE_MIN = "2024-01-01";

/** Why a call date (YYYY-MM-DD) is refused, or null: a real day, from 2024 on, not after today in India. */
export function callDateError(day: string, now: Date): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return "Pick a real date.";
  if (day < CALL_DATE_MIN) return "Pick a date from 2024 on.";
  if (day > istDay(now)) return "The call date can't be in the future.";
  return null;
}
/** The stored called_at: today keeps the save time; an earlier day is noon India time (06:30 UTC), so it shows on that day. */
export const callDateStamp = (day: string, now: Date): Date => (day === istDay(now) ? now : new Date(`${day}T06:30:00Z`));

/** Why a tick or undo is refused, or null when it is allowed. */
export function callChangeError(cur: { call1: boolean; call2: boolean }, req: { call: CallNo; done: boolean }): string | null {
  if (req.done) return req.call === 2 && !cur.call1 ? "Mark Call 1 first." : null;
  if (req.call === 1 && !cur.call1) return "Call 1 isn't marked.";
  if (req.call === 2 && !cur.call2) return "Call 2 isn't marked.";
  if (req.call === 1 && cur.call2) return "Undo Call 2 first.";
  return null;
}


/** Call 2 never dated before Call 1 (India days; the same day is fine). `at` is the date being saved for `call`. */
export function callOrderError(cur: { call1: CallMark | null; call2: CallMark | null }, call: CallNo, at: Date): string | null {
  if (call === 2 && cur.call1 && istDay(at) < istDay(new Date(cur.call1.at))) return "Call 2 can't be dated before Call 1.";
  if (call === 1 && cur.call2 && istDay(at) > istDay(new Date(cur.call2.at))) return "Call 1 can't be dated after Call 2.";
  return null;
}

/** The latest call note and date (Call 2 over Call 1). */
export const latestCall = (f: FollowUp): CallMark | null => f.call2 ?? f.call1;
export const hasAnyFollowUp = (f: FollowUp) => f.call1 !== null || f.call2 !== null;

const DAY_FMT = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
/** "27 Nov", India time. */
export const shortDay = (iso: string) => DAY_FMT.format(new Date(iso));

/** The two calls in words, as the table cell, its title and the CSV say them: "Call 1 ✓ 28 Nov · Call 2 –". */
export function followUpText(f: FollowUp): string {
  const one = (label: string, at: string | null) => (at ? `${label} ✓ ${shortDay(at)}` : `${label} –`);
  return [one("Call 1", f.call1?.at ?? null), one("Call 2", f.call2?.at ?? null)].join(" · ");
}

const STAMP_FMT = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
/** One history line: "Call 1 marked by Priya 28 Nov, 4:10 PM (call on 20 Nov)" (India time). The note is shown under it. */
export function historyText(h: { status: string; at: string; by: string | null; calledAt?: string | null }): string {
  const n = h.status.startsWith("call_2") ? 2 : 1;
  const what = h.status.endsWith("_undone") ? "undone" : "marked";
  const when = STAMP_FMT.format(new Date(h.at)).replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
  const day = h.calledAt && shortDay(h.calledAt) !== shortDay(h.at) ? ` (call on ${shortDay(h.calledAt)})` : "";
  return `Call ${n} ${what}${h.by ? ` by ${h.by}` : ""} ${when}${day}`;
}
