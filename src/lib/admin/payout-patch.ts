import { z } from "zod";

import { hhmm, isoDate, paidAtOf, paidOnProblem } from "./billing/stipend.ts";
import { istDayKey } from "./revenue.ts";

/**
 * The body of PATCH /api/admin/payouts/[id]. Only these fields are read, so an amount, kind or raw sent by a client is dropped.
 * `paidOn` + `paidTime` (India time) are what the Mark paid dialog sends; without them the payout is paid "now".
 */
export const payoutPatchSchema = z
  .object({
    status: z.enum(["pending", "paid", "failed"]).optional(),
    referenceId: z.string().trim().max(64).nullish(),
    /** Staff note. Stored in `raw.opsNote`: `notes` is the role name the stipend email quotes in legacy (DB-17), so it is never overwritten. */
    opsNote: z.string().trim().max(500).nullish(),
    /** Old name for `opsNote`, still accepted. */
    notes: z.string().trim().max(500).nullish(),
    paidOn: isoDate.optional(),
    paidTime: hhmm.optional(),
  })
  .refine((b) => b.status !== undefined || b.referenceId !== undefined || b.opsNote !== undefined || b.notes !== undefined, { message: "Nothing to update" })
  .refine((b) => b.status !== "paid" || (b.referenceId ?? "").trim().length > 0, { message: "A bank reference is required to mark a payout paid" });

/** When a payout was paid: the typed India date and time, else now. Never in the future. */
export function markPaidAt(b: { paidOn?: string; paidTime?: string }, now: Date = new Date()): { ok: true; paidAt: Date } | { ok: false; error: string } {
  if (b.paidOn === undefined) return b.paidTime === undefined ? { ok: true, paidAt: now } : { ok: false, error: "Pick the payment date" };
  const problem = paidOnProblem(b.paidOn, now, b.paidTime);
  if (problem) return { ok: false, error: problem };
  // A date alone: today means now, any earlier day means noon of it (like the stipend log).
  return { ok: true, paidAt: b.paidTime === undefined && b.paidOn === istDayKey(now) ? now : paidAtOf(b.paidOn, b.paidTime) };
}

/** The status moves the ledger refuses: paid money is never reopened or paid twice, and only a pending payout can be marked paid. */
export function payoutTransitionProblem(from: string, to: string | undefined): { status: 409; error: string } | null {
  if (to === undefined) return null;
  if (from === "paid") return { status: 409, error: to === "paid" ? "Already paid" : "This payout is already paid and can't be reopened" };
  if (to === "paid" && from !== "pending") return { status: 409, error: "Only a pending payout can be marked paid" };
  return null;
}

/**
 * What the audit row for an intern-payout PATCH says. Pure, so the rule "every edit leaves a trail" is testable
 * without a database. Returns null when the PATCH changes nothing (no row is written for a no-op).
 *
 * The note text is never copied into the log (it can carry bank-return details); only that it changed.
 * `to: paid` is not handled here: marking paid has its own action (`payout.mark_paid`).
 */
export type PatchedPayout = { internId: string; status: string; referenceId?: string | null; raw: unknown };
export type PayoutPatchBody = { status?: string; referenceId?: string | null; opsNote?: string | null; notes?: string | null };

export type PayoutPatchAudit = {
  internId: string;
  statusFrom?: string;
  statusTo?: string;
  referenceFrom?: string | null;
  referenceTo?: string | null;
  noteChanged?: true;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function payoutPatchAudit(existing: PatchedPayout, body: PayoutPatchBody): PayoutPatchAudit | null {
  const meta: PayoutPatchAudit = { internId: existing.internId };
  let changed = false;

  if (body.status !== undefined && body.status !== existing.status) {
    meta.statusFrom = existing.status;
    meta.statusTo = body.status;
    changed = true;
  }
  if (body.referenceId !== undefined) {
    const from = text(existing.referenceId) || null;
    const to = text(body.referenceId) || null;
    if (from !== to) {
      meta.referenceFrom = from;
      meta.referenceTo = to;
      changed = true;
    }
  }
  const note = body.opsNote !== undefined ? body.opsNote : body.notes;
  if (note !== undefined) {
    const raw = existing.raw && typeof existing.raw === "object" ? (existing.raw as Record<string, unknown>) : {};
    if (text(note) !== text(raw.opsNote)) {
      meta.noteChanged = true;
      changed = true;
    }
  }
  return changed ? meta : null;
}
