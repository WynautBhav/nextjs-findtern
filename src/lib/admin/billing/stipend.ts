import { z } from "zod";

import { istDayKey } from "../revenue.ts";

/**
 * Manual stipend log: an admin records a transfer that was made outside the app. It is an ordinary `intern_payouts`
 * row (status paid, kind stipend) so the intern's Stipend page, the payout reports and every total already read it.
 * `raw.source = "manual_log"` marks it; only such rows may be edited here. Pure: no DB (the routes run it).
 */
export const MANUAL_SOURCE = "manual_log";

/** Largest single entry, in minor units: a guard against a slipped decimal, well inside the integer column. */
export const MAX_STIPEND_MINOR = 1_000_000_000;

const trimmed = (max: number) => z.string().trim().max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the payment date").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Pick a real date");

const fields = {
  amountMinor: z.number({ error: "Enter the amount" }).int("Enter the amount").positive("The amount must be more than 0").max(MAX_STIPEND_MINOR, "That amount is too large"),
  currency: z.enum(["INR", "USD"], { error: "Pick INR or USD" }),
  referenceId: trimmed(64).min(1, "Enter the bank reference"),
  // "" means none (and, on an edit, clears it).
  paymentId: trimmed(64).optional(),
  paidOn: isoDate,
  notes: trimmed(500).optional(),
};

export const createSchema = z.object({ internId: z.string().trim().min(1, "Pick a candidate").max(64), ...fields });
export const updateSchema = z
  .object(fields)
  .partial()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to update" });

/** A payment date cannot be in the future (India day), so a typo does not book next year's stipend. */
export function paidOnProblem(paidOn: string, now: Date = new Date()): string | null {
  const today = istDayKey(now);
  return today && paidOn > today ? "The payment date cannot be in the future" : null;
}

/** The moment stored for a payment date: noon India time, so every clock reads the same calendar day. */
export const paidAtOf = (paidOn: string) => new Date(`${paidOn}T12:00:00+05:30`);

export type ManualRaw = { source: typeof MANUAL_SOURCE; paymentId?: string; opsNote?: string; loggedBy: string; loggedAt: string };

export const isManualPayout = (raw: unknown): boolean => typeof raw === "object" && raw !== null && (raw as { source?: unknown }).source === MANUAL_SOURCE;

/** The `intern_payouts` insert values for a new entry. */
export function manualPayoutValues(input: z.infer<typeof createSchema>, adminId: string, now: Date = new Date()) {
  const raw: ManualRaw = {
    source: MANUAL_SOURCE,
    ...(input.paymentId ? { paymentId: input.paymentId } : {}),
    ...(input.notes ? { opsNote: input.notes } : {}),
    loggedBy: adminId,
    loggedAt: now.toISOString(),
  };
  return {
    internId: input.internId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    status: "paid" as const,
    method: "bank",
    referenceId: input.referenceId,
    kind: "stipend" as const,
    paidAt: paidAtOf(input.paidOn),
    raw: raw as unknown as Record<string, unknown>,
  };
}

/**
 * The columns and the new `raw` an edit writes, and what changed for the audit row. Field names only for the free
 * text (a note can quote bank details); amounts and references are the trail.
 */
export function manualPayoutPatch(existing: { amountMinor: number; currency: string; referenceId: string | null; paidAt: Date | null; raw: unknown }, body: z.infer<typeof updateSchema>) {
  const set: Record<string, unknown> = {};
  const raw = { ...((existing.raw ?? {}) as Record<string, unknown>) };
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  if (body.amountMinor !== undefined && body.amountMinor !== existing.amountMinor) {
    set.amountMinor = body.amountMinor;
    changed.amountMinor = { from: existing.amountMinor, to: body.amountMinor };
  }
  if (body.currency !== undefined && body.currency !== existing.currency) {
    set.currency = body.currency;
    changed.currency = { from: existing.currency, to: body.currency };
  }
  if (body.referenceId !== undefined && body.referenceId !== (existing.referenceId ?? "")) {
    set.referenceId = body.referenceId;
    changed.referenceId = { from: existing.referenceId, to: body.referenceId };
  }
  if (body.paidOn !== undefined && istDayKey(existing.paidAt) !== body.paidOn) {
    set.paidAt = paidAtOf(body.paidOn);
    changed.paidOn = { from: istDayKey(existing.paidAt), to: body.paidOn };
  }
  for (const [field, key] of [["paymentId", "paymentId"], ["notes", "opsNote"]] as const) {
    const to = body[field];
    if (to === undefined || to === (typeof raw[key] === "string" ? raw[key] : "")) continue;
    if (to) raw[key] = to;
    else delete raw[key];
    changed[field] = { from: "(text)", to: to ? "(text)" : "(cleared)" };
  }
  if (Object.keys(changed).length > 0) set.raw = raw;
  return { set, changed };
}
