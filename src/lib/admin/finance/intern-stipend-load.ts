import { and, eq, inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { bandIdForScore, type BandId } from "@/lib/pricing-config";
import { dayDetails } from "@/lib/employer-timesheets";
import { parseOffer, WEEKLY_SCHEDULES } from "@/lib/offer";
import { heatDues, loadPlacementDues } from "@/lib/admin/payout-list";
import { proposalOf } from "@/lib/admin/stipend-dues";
import type { Heat } from "@/lib/admin/heat";
import { isoDay } from "@/lib/timesheet-days";
import { phoneText } from "@/lib/admin/contacts";
import { sheetViews, type SheetView } from "./stipend-sheets";
import { breakdownOf, HOURS_PER_MONTH, hoursIn, liabilityOf, monthWindow, purposeOf, stipendCalc, stipendHoursOf, type Liability, type SheetDay, type StipendCalc } from "./intern-stipend";

/**
 * Billing & payments › Intern › Stipend (owner spec, 3 Dec 2026): one row per hired internship that carries a stipend,
 * on the same facts as /admin/payouts' Dues by placement (`loadPlacementDues`, `heatDues`), so the month counts, the
 * next pay date and the heat never differ between the two. Adds the liability (deductions from `raw.stipend` on paid
 * stipend payouts) and the next month's payable worked out from its approved timesheet. Payroll is not here: it has its
 * own tab. ₹ only.
 */

export type StipendRow = {
  proposalId: string;
  internId: string;
  internName: string;
  email: string | null;
  phone: string | null;
  companyName: string;
  employerId: string | null;
  /** The offer as the intern accepted it: working week, hours booked, paid leave a month, shift. */
  terms: { schedule: string; hoursPerMonth: number; paidLeavesPerMonth: number; shift: string } | null;
  projectName: string;
  band: BandId | null;
  score: number | null;
  startDate: string | null;
  months: number;
  monthlyMinor: number;
  paidMonths: number;
  liability: Liability;
  /** The next month to pay (1-based), null when every month is paid. */
  nextMonth: number | null;
  purpose: string | null;
  nextDate: string | null;
  heat: Heat | null;
  status: "paid_up" | "due" | "overdue" | "queued" | "upcoming";
  /** A payout for the next month already waits to be marked paid. */
  pendingPayoutId: string | null;
  /** The next month's payable from its approved timesheet; `approvedDays` 0 when no sheet is approved yet. */
  /** hoursPerMonth: the hours the employer booked a month, which the stipend is spread over. */
  estimate: (StipendCalc & { approvedDays: number; paidLeaveDays: number; hoursPerMonth: number; window: { start: string; end: string } | null }) | null;
  lastPaid: { amountMinor: number; paidAt: string | null } | null;
  /** Every timesheet of the internship, oldest period first, for the second window beside Log a payment. */
  sheets: SheetView[];
};

export async function loadStipendRows(now: Date = new Date()): Promise<StipendRow[]> {
  const db = getDb();
  const dues = (await heatDues(await loadPlacementDues(), now)).filter((d) => d.monthlyShareMinor > 0);
  if (!dues.length) return [];
  const proposalIds = dues.map((d) => d.proposalId);
  const internIds = [...new Set(dues.map((d) => d.internId))];

  const [payouts, sheets, offers, users, onboarding] = await Promise.all([
    db
      .select({ internId: schema.internPayouts.internId, status: schema.internPayouts.status, kind: schema.internPayouts.kind, raw: schema.internPayouts.raw, amountMinor: schema.internPayouts.amountMinor, paidAt: schema.internPayouts.paidAt })
      .from(schema.internPayouts)
      .where(and(inArray(schema.internPayouts.internId, internIds), eq(schema.internPayouts.kind, "stipend"))),
    db
      .select({ id: schema.timesheets.id, proposalId: schema.timesheets.proposalId, status: schema.timesheets.status, entries: schema.timesheets.entries, periodStart: schema.timesheets.periodStart, periodEnd: schema.timesheets.periodEnd })
      .from(schema.timesheets)
      .where(inArray(schema.timesheets.proposalId, proposalIds)),
    db.select({ id: schema.proposals.id, employerId: schema.proposals.employerId, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency }).from(schema.proposals).where(inArray(schema.proposals.id, proposalIds)),
    db.select({ id: schema.users.id, email: schema.users.email, cc: schema.users.countryCode, phone: schema.users.phoneNumber }).from(schema.users).where(inArray(schema.users.id, internIds)),
    db.select({ userId: schema.internOnboarding.userId, extraData: schema.internOnboarding.extraData }).from(schema.internOnboarding).where(inArray(schema.internOnboarding.userId, internIds)),
  ]);

  const emailOf = new Map(users.map((u) => [u.id, u.email]));
  const phoneOf = new Map(users.map((u) => [u.id, phoneText(u.cc, u.phone)]));
  const scoreOf = new Map<string, number>();
  for (const o of onboarding) {
    const s = Number(((o.extraData ?? {}) as Record<string, unknown>).findternScore);
    if (Number.isFinite(s) && !scoreOf.has(o.userId)) scoreOf.set(o.userId, s);
  }
  const parsed = new Map(offers.map((o) => [o.id, parseOffer(o.offerDetails, o.currency)]));
  const leavesOf = new Map([...parsed].map(([id, o]) => [id, o.paidLeavesPerMonth]));
  const hoursOf = new Map([...parsed].map(([id, o]) => [id, stipendHoursOf(o)]));
  const employerOf = new Map(offers.map((o) => [o.id, o.employerId]));
  // The terms the intern accepted, as their offer page shows them, so Log a payment can be checked against them.
  const termsOf = new Map(
    [...parsed].map(([id, o]) => [
      id,
      {
        schedule: WEEKLY_SCHEDULES[o.weeklySchedule].label,
        hoursPerMonth: stipendHoursOf(o),
        paidLeavesPerMonth: o.paidLeavesPerMonth,
        shift: o.shiftFrom === "flexible" || !o.shiftFrom ? "Flexible hours" : `${o.shiftFrom} to ${o.shiftTo}${o.timezone ? ` (${o.timezone})` : ""}`,
      },
    ]),
  );

  const deductionsOf = new Map<string, number>();
  const lastOf = new Map<string, { amountMinor: number; paidAt: string | null }>();
  for (const p of payouts) {
    if (String(p.status).toLowerCase() !== "paid") continue;
    const id = proposalOf(p.raw);
    if (!id) continue;
    deductionsOf.set(id, (deductionsOf.get(id) ?? 0) + (breakdownOf(p.raw)?.deductionMinor ?? 0));
    const at = p.paidAt ? new Date(p.paidAt).toISOString() : null;
    const have = lastOf.get(id);
    if (!have || (at ?? "") > (have.paidAt ?? "")) lastOf.set(id, { amountMinor: p.amountMinor, paidAt: at });
  }
  const daysOf = new Map<string, SheetDay[]>();
  const sheetsOf = new Map<string, typeof sheets>();
  for (const s of sheets) {
    sheetsOf.set(s.proposalId, [...(sheetsOf.get(s.proposalId) ?? []), s]);
    // Only an approved sheet counts toward the payable month; the others are shown beside it but not paid on.
    if (s.status !== "approved") continue;
    const list = daysOf.get(s.proposalId) ?? [];
    for (const d of dayDetails(s.entries, s.periodStart, s.periodEnd)) list.push({ date: d.date, status: d.status, hours: d.hours });
    daysOf.set(s.proposalId, list);
  }
  const today = isoDay(now);

  return dues.map((d): StipendRow => {
    const score = scoreOf.get(d.internId) ?? null;
    const nextMonth = d.remainingMonths > 0 ? d.paidMonths + 1 : null;
    const window = nextMonth ? monthWindow(d.startDate, d.months, nextMonth) : null;
    const paidLeaveDays = leavesOf.get(d.proposalId) ?? 0;
    const hours = window ? hoursIn(daysOf.get(d.proposalId) ?? [], window) : { workedHours: 0, absentHours: 0, days: 0 };
    const hoursPerMonth = hoursOf.get(d.proposalId) ?? HOURS_PER_MONTH;
    const estimate = nextMonth ? { ...stipendCalc({ monthlyMinor: d.monthlyShareMinor, workedHours: hours.workedHours, absentHours: hours.absentHours, paidLeaveDays, hoursPerMonth }), approvedDays: hours.days, paidLeaveDays, hoursPerMonth, window } : null;
    const status: StipendRow["status"] = !nextMonth ? "paid_up" : d.pending ? "queued" : d.nextDate && d.nextDate < today ? "overdue" : d.nextDate && d.nextDate <= today ? "due" : "upcoming";
    return {
      proposalId: d.proposalId,
      internId: d.internId,
      internName: d.internName,
      email: emailOf.get(d.internId) ?? null,
      phone: phoneOf.get(d.internId) ?? null,
      companyName: d.companyName,
      employerId: employerOf.get(d.proposalId) ?? null,
      terms: termsOf.get(d.proposalId) ?? null,
      projectName: d.projectName,
      band: score !== null ? bandIdForScore(score) : null,
      score,
      startDate: d.startDate,
      months: d.months,
      monthlyMinor: d.monthlyShareMinor,
      paidMonths: d.paidMonths,
      liability: liabilityOf({ months: d.months, monthlyMinor: d.monthlyShareMinor, paidMinor: d.paidMinor, deductionsMinor: deductionsOf.get(d.proposalId) ?? 0 }),
      nextMonth,
      purpose: nextMonth ? purposeOf(nextMonth, d.months) : null,
      nextDate: d.nextDate,
      heat: d.heat,
      status,
      pendingPayoutId: d.pendingPayoutId,
      estimate,
      lastPaid: lastOf.get(d.proposalId) ?? null,
      // Only rows with a month still to pay open Log a payment, so only they carry their sheets to the browser.
      sheets: nextMonth ? sheetViews(sheetsOf.get(d.proposalId) ?? []) : [],
    };
  });
}
