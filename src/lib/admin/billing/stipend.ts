import { z } from "zod";

import { isHiredProposal } from "../../hire-status.ts";
import { isPayrollFullTime, parseOffer } from "../../offer.ts";
import { istDayKey } from "../revenue.ts";

/**
 * Manual stipend log: an admin records a transfer that was made outside the app. It is an ordinary `intern_payouts`
 * row (status paid, kind stipend, completion_bonus or payroll) so the intern's Stipend page, the payout reports and every total already read it.
 * `raw.source = "manual_log"` marks it; only such rows may be edited here. Pure: no DB (the routes run it).
 */
export const MANUAL_SOURCE = "manual_log";

/** Largest single entry, in minor units: a guard against a slipped decimal, well inside the integer column. */
export const MAX_STIPEND_MINOR = 1_000_000_000;

const trimmed = (max: number) => z.string().trim().max(max);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the payment date").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Pick a real date");

export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a real time");
/** The time of day a payment gets when none is given (and what rows logged before times existed carry). */
const NO_TIME = "12:00";

const fields = {
  amountMinor: z.number({ error: "Enter the amount" }).int("Enter the amount").positive("The amount must be more than 0").max(MAX_STIPEND_MINOR, "That amount is too large"),
  // Candidate money is ₹ only: the API refuses USD for any intern payout.
  currency: z.literal("INR", { error: "Stipends and bonuses are paid in INR" }),
  referenceId: trimmed(64).min(1, "Enter the bank reference"),
  // "" means none (and, on an edit, clears it).
  paymentId: trimmed(64).optional(),
  paidOn: isoDate,
  // India time. Optional: an old client that sends only a date still works (noon).
  paidTime: hhmm.optional(),
  notes: trimmed(500).optional(),
};

export const PAYOUT_KINDS = ["stipend", "completion_bonus", "payroll"] as const;

/**
 * How a stipend amount was reached (Stipend tab › Log a payment): the month, the unpaid hours and the deduction they
 * cost. Stored on the row as `raw.stipend`; the deduction leaves the internship's total liability for good.
 */
export const stipendBreakdownSchema = z.object({
  month: z.number().int().min(1).max(24),
  monthlyMinor: z.number().int().min(0).max(MAX_STIPEND_MINOR),
  hourlyMinor: z.number().min(0).max(MAX_STIPEND_MINOR),
  workedHours: z.number().min(0).max(1000),
  absentHours: z.number().min(0).max(1000),
  unpaidHours: z.number().min(0).max(1000),
  deductionMinor: z.number().int().min(0).max(MAX_STIPEND_MINOR),
});
export type StipendBreakdownInput = z.infer<typeof stipendBreakdownSchema>;

/**
 * `kind` is an allow-list; `proposalId` (the internship, or for payroll the full-time hire) is required for a completion
 * bonus or a payroll salary, and optional for a stipend (Log a payment ties the month to its internship). `breakdown`
 * is read only for a stipend tied to an internship, and its deduction must leave exactly the amount paid.
 */
export const createSchema = z
  .object({ internId: z.string().trim().min(1, "Pick a candidate").max(64), kind: z.enum(PAYOUT_KINDS, { error: "Pick Stipend, Completion bonus or Payroll salary" }).optional(), proposalId: trimmed(64).optional(), breakdown: stipendBreakdownSchema.optional(), ...fields })
  .superRefine((b, ctx) => {
    if (b.kind === "completion_bonus" && !b.proposalId) ctx.addIssue({ code: "custom", path: ["proposalId"], message: "Pick the internship this bonus is for" });
    if (b.kind === "payroll" && !b.proposalId) ctx.addIssue({ code: "custom", path: ["proposalId"], message: "Pick the full-time hire this salary is for" });
    if (b.breakdown) {
      if ((b.kind ?? "stipend") !== "stipend" || !b.proposalId) ctx.addIssue({ code: "custom", path: ["breakdown"], message: "A stipend breakdown needs its internship" });
      else if (b.breakdown.deductionMinor > b.breakdown.monthlyMinor) ctx.addIssue({ code: "custom", path: ["breakdown"], message: "The deduction is more than the month's stipend" });
    }
  });

/** Why a proposal cannot take a payroll salary payment (null when it can): it must be a hire on a USD full-time offer, the kind Findtern runs payroll for. */
export function payrollHireProblem(p: { status?: string | null; hiredAt?: Date | string | null; offerDetails: unknown; currency?: string | null }): string | null {
  if (!isHiredProposal(p)) return "That offer is not hired yet";
  return isPayrollFullTime(parseOffer(p.offerDetails, p.currency)) ? null : "That hire is not on a payroll full-time offer";
}
export const updateSchema = z
  .object(fields)
  .partial()
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to update" });

/** A payment cannot be in the future (India time), so a typo does not book next year's stipend. Without a time only the day is checked. */
export function paidOnProblem(paidOn: string, now: Date = new Date(), paidTime?: string): string | null {
  if (paidTime) return paidAtOf(paidOn, paidTime).getTime() > now.getTime() ? "The payment time cannot be in the future" : null;
  const today = istDayKey(now);
  return today && paidOn > today ? "The payment date cannot be in the future" : null;
}

/** The moment stored for a payment: the given India time, else noon, so every clock reads the same calendar day. */
export const paidAtOf = (paidOn: string, paidTime: string = NO_TIME) => new Date(`${paidOn}T${paidTime}:00+05:30`);

/** `HH:mm` India time of an instant. */
export const istHm = (when: Date) => new Date(when.getTime() + 330 * 60_000).toISOString().slice(11, 16);

export type ManualRaw = { source: typeof MANUAL_SOURCE; proposalId?: string; paymentId?: string; opsNote?: string; loggedBy: string; loggedAt: string; stipend?: StipendBreakdownInput };

export const isManualPayout = (raw: unknown): boolean => typeof raw === "object" && raw !== null && (raw as { source?: unknown }).source === MANUAL_SOURCE;

/** The `intern_payouts` insert values for a new entry. */
export function manualPayoutValues(input: z.infer<typeof createSchema>, adminId: string, now: Date = new Date()) {
  const raw: ManualRaw = {
    source: MANUAL_SOURCE,
    // A payroll row links its hire as stipend rows do (raw.proposalId); stipend readers skip it by kind. A stipend
    // logged against its internship links it too, so it counts as that month (stipendDues) and carries its breakdown.
    ...(input.kind === "payroll" || ((input.kind ?? "stipend") === "stipend" && input.proposalId) ? { proposalId: input.proposalId } : {}),
    ...((input.kind ?? "stipend") === "stipend" && input.proposalId && input.breakdown ? { stipend: input.breakdown } : {}),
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
    kind: input.kind ?? "stipend",
    // A bonus row must carry its internship (db check); its raw never gets `proposalId`, which would tie it to a stipend placement.
    bonusProposalId: input.kind === "completion_bonus" ? (input.proposalId ?? null) : null,
    paidAt: paidAtOf(input.paidOn, input.paidTime),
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
  if (body.paidOn !== undefined || body.paidTime !== undefined) {
    const was = existing.paidAt ? { day: istDayKey(existing.paidAt) ?? "", time: istHm(existing.paidAt) } : { day: "", time: NO_TIME };
    const to = { day: body.paidOn ?? was.day, time: body.paidTime ?? was.time };
    if (to.day && (to.day !== was.day || to.time !== was.time)) {
      set.paidAt = paidAtOf(to.day, to.time);
      changed.paidOn = { from: `${was.day} ${was.time}`, to: `${to.day} ${to.time}` };
    }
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
