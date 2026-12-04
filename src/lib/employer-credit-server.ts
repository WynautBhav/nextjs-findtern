import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { Tx } from "@/lib/advisory-lock";
import { recordAdminAudit } from "@/lib/admin/audit";
import { mailFindternAdmin } from "@/lib/college/mail";
import { getDb, schema } from "@/lib/db";
import { placementLedger } from "@/lib/dues";
import { creditLabel, monthChargeMinor, orderCredits, monthIsPaid, monthsCompletedBy, orderForMonth, planConsume, planCreditUse, surplusFor, type CreditUse } from "@/lib/employer-credit";
import { hoursRefundedOn, monthHours, paidForMonth, WORK_DAYS } from "@/lib/admin/finance/employer-hours-refund";
import { DEFAULT_DAY_HOURS } from "@/lib/employer-timesheets";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { parseOffer } from "@/lib/offer";
import { refundGstMinor, settledOrders } from "@/lib/refund-accounting";

/** Who wrote a row nobody clicked for (the audit log's actor). */
export const SURPLUS_ACTOR = "system:timesheet-surplus";

type Db = ReturnType<typeof getDb>;
type Q = Db | Tx;

/**
 * After an employer approves a timesheet: for each engagement month the approval completes, if the month was paid
 * and fewer hours were approved than paid for, write one pending credit (the unique index makes a repeat a no-op)
 * and tell the admins. Best effort: never throws, so an approval is never undone by this.
 */
export async function reconcileApprovedSheet(sheetId: string): Promise<number> {
  try {
    const db = getDb();
    const [sheet] = await db.select().from(schema.timesheets).where(eq(schema.timesheets.id, sheetId)).limit(1);
    if (!sheet || sheet.status !== "approved") return 0;
    const [proposal] = await db
      .select({ id: schema.proposals.id, status: schema.proposals.status, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency, hiredAt: schema.proposals.hiredAt, employerId: schema.proposals.employerId })
      .from(schema.proposals)
      .where(eq(schema.proposals.id, sheet.proposalId))
      .limit(1);
    if (!proposal) return 0;
    const offer = parseOffer(proposal.offerDetails, proposal.currency);
    if (offer.fullTime || !(offer.monthlyHours > 0)) return 0;
    const [approved, orders] = await Promise.all([
      db.select().from(schema.timesheets).where(and(eq(schema.timesheets.proposalId, proposal.id), eq(schema.timesheets.status, "approved"))),
      db
        .select({ id: schema.employerPayments.id, status: schema.employerPayments.status, raw: schema.employerPayments.raw, paidAt: schema.employerPayments.paidAt, amountMinor: schema.employerPayments.amountMinor, currency: schema.employerPayments.currency })
        .from(schema.employerPayments)
        .where(eq(schema.employerPayments.employerId, proposal.employerId)),
    ]);
    const done = monthsCompletedBy(offer.startDate, offer.months, approved, sheet);
    if (done.length === 0) return 0;
    const ledger = placementLedger(proposal, orders);
    const charge = monthChargeMinor(ledger);
    let created = 0;
    for (const m of done) {
      if (!monthIsPaid(ledger, m.k) || charge == null) continue;
      // Already refunded for hours on Billing › Employers › Refunds: never a second credit for the same month.
      if (hoursRefundedOn(orderForMonth(proposal.id, m.k, settledOrders(orders)), proposal.id, m.k)) continue;
      // The Refunds rule (owner brief v2, 4 Dec 2026), so the credit and the refund for one month are the same amount.
      // Monthly: fixed offs on working days and the paid leave still unused count as hours given. Upfront: worked hours only.
      const hrs = monthHours(approved.map((x) => ({ proposalId: x.proposalId, status: x.status, periodStart: x.periodStart.toISOString(), periodEnd: x.periodEnd.toISOString(), entries: x.entries })), { start: m.start, end: m.end }, WORK_DAYS[offer.weeklySchedule] ?? WORK_DAYS.mon_fri);
      const allowance = Math.max(0, offer.paidLeavesPerMonth || 0);
      const unusedLeave = Math.max(0, allowance - Math.min(allowance, Math.ceil(hrs.leaveHours / DEFAULT_DAY_HOURS))) * DEFAULT_DAY_HOURS;
      const given = ledger.plan === "upfront" ? 0 : hrs.fixedOffHours + unusedLeave;
      // What the month really cost after a promo code, as on Refunds, so the credit and the refund stay one figure.
      const paid = paidForMonth(charge, orderForMonth(proposal.id, m.k, settledOrders(orders))).paidMinor;
      const s = surplusFor({ hoursPaid: offer.monthlyHours, hoursWorked: m.hours + given, monthChargeMinor: paid, currency: offer.currency });
      if (!s) continue;
      const [row] = await db
        .insert(schema.employerCredits)
        .values({
          employerId: proposal.employerId,
          proposalId: proposal.id,
          timesheetId: sheet.id,
          monthIndex: m.k,
          monthStart: m.start,
          currency: offer.currency,
          hoursPaid: String(s.hoursPaid),
          hoursWorked: String(s.hoursWorked),
          rateMinor: s.rateMinor,
          amountMinor: s.amountMinor,
          gstMinor: s.gstMinor,
        })
        .onConflictDoNothing()
        .returning({ id: schema.employerCredits.id });
      if (!row) continue;
      created += 1;
      await recordAdminAudit(db, {
        adminId: SURPLUS_ACTOR,
        action: "credit.surplus_found",
        targetType: "employer_credit",
        targetId: row.id,
        meta: { employerId: proposal.employerId, proposalId: proposal.id, timesheetId: sheet.id, month: m.k, hoursPaid: s.hoursPaid, hoursWorked: s.hoursWorked, amountMinor: s.amountMinor, currency: offer.currency },
      });
      const [company] = await db.select({ name: schema.employers.companyName }).from(schema.employers).where(eq(schema.employers.id, proposal.employerId)).limit(1);
      await mailFindternAdmin(
        emails.timesheetSurplusFound({
          companyName: company?.name || "A company",
          month: creditLabel(m.start).replace(/^Credit from /, ""),
          amount: formatMoney(s.amountMinor, offer.currency),
          hours: `${s.hoursPaid} / ${s.hoursWorked}`,
        }),
      );
    }
    return created;
  } catch (err) {
    console.error("[employer-credit] reconcile failed", sheetId, err);
    return 0;
  }
}

/** Rolled-over credit an employer has not used yet, oldest first, less what open (unpaid) orders already hold. */
export async function freeCredits(q: Q, employerId: string, currency: string): Promise<{ id: string; amountMinor: number; monthStart: string | null }[]> {
  const c = schema.employerCredits;
  const rows = await q
    .select({ id: c.id, amountMinor: c.amountMinor, monthStart: c.monthStart })
    .from(c)
    .where(and(eq(c.employerId, employerId), eq(c.currency, currency), eq(c.status, "rolled_over"), isNull(c.appliedPaymentId)))
    .orderBy(asc(c.createdAt), asc(c.id));
  if (rows.length === 0) return [];
  const open = await q
    .select({ raw: schema.employerPayments.raw })
    .from(schema.employerPayments)
    .where(and(eq(schema.employerPayments.employerId, employerId), eq(schema.employerPayments.status, "created"), sql`${schema.employerPayments.raw} ? 'credit'`));
  const held = new Map<string, number>();
  for (const o of open) for (const u of creditUsesOf(o.raw)) held.set(u.id, (held.get(u.id) ?? 0) + u.minor);
  return rows.map((r) => ({ ...r, amountMinor: r.amountMinor - (held.get(r.id) ?? 0) })).filter((r) => r.amountMinor > 0);
}

export type CheckoutCredit = { appliedMinor: number; uses: (CreditUse & { label: string })[] };

/** The credit that comes off a payment of `payableMinor`, server side. The order stores it as `raw.credit`. */
export async function creditForCheckout(q: Q, employerId: string, currency: string, payableMinor: number): Promise<CheckoutCredit> {
  const free = await freeCredits(q, employerId, currency);
  const plan = planCreditUse(free, payableMinor);
  const label = new Map(free.map((f) => [f.id, creditLabel(f.monthStart)]));
  return { appliedMinor: plan.appliedMinor, uses: plan.uses.map((u) => ({ ...u, label: label.get(u.id) ?? "Credit" })) };
}

/** Under the employer's payment lock: are the credits this order was priced with still free? */
export async function creditStillFree(tx: Tx, employerId: string, currency: string, credit: CheckoutCredit): Promise<boolean> {
  if (credit.uses.length === 0) return true;
  const free = new Map((await freeCredits(tx, employerId, currency)).map((f) => [f.id, f.amountMinor]));
  return credit.uses.every((u) => (free.get(u.id) ?? 0) >= u.minor);
}

/** The credit uses an order recorded (`raw.credit.uses`). */
export const creditUsesOf = (raw: unknown): CreditUse[] => orderCredits(raw).map(({ id, minor }) => ({ id, minor }));

/**
 * Inside the settlement transaction, after the order is claimed paid: marks each credit it used as used by it, once.
 * A credit used in part is cut to the part used and its rest becomes a new rolled-over credit. When a credit was
 * used elsewhere meanwhile, nothing is consumed and the order is flagged for accounts (it was paid short).
 */
export async function consumeOrderCredits(tx: Tx, order: { id: string; employerId: string; raw: unknown; currency: string }): Promise<void> {
  const uses = creditUsesOf(order.raw);
  if (uses.length === 0) return;
  const c = schema.employerCredits;
  const rows = await tx
    .select()
    .from(c)
    .where(and(eq(c.employerId, order.employerId), inArray(c.id, uses.map((u) => u.id))))
    .orderBy(asc(c.id))
    .for("update");
  const plan = planConsume(rows, uses);
  if (!plan.ok) {
    await tx
      .update(schema.employerPayments)
      .set({ raw: sql`coalesce(${schema.employerPayments.raw}, '{}'::jsonb) || ${JSON.stringify({ creditUnavailable: { detail: plan.reason, uses } })}::jsonb` })
      .where(eq(schema.employerPayments.id, order.id));
    console.error(`[employer-credit] order ${order.id}: ${plan.reason}`);
    return;
  }
  const now = new Date();
  for (const a of plan.apply) {
    await tx
      .update(c)
      .set({ appliedPaymentId: order.id, amountMinor: a.minor, gstMinor: refundGstMinor(a.minor, order.currency), updatedAt: now })
      .where(and(eq(c.id, a.id), eq(c.status, "rolled_over"), isNull(c.appliedPaymentId)));
  }
  for (const l of plan.leftover) {
    const from = rows.find((r) => r.id === l.fromId)!;
    await tx.insert(c).values({
      employerId: from.employerId,
      proposalId: from.proposalId,
      timesheetId: from.timesheetId,
      monthIndex: from.monthIndex,
      monthStart: from.monthStart,
      currency: from.currency,
      hoursPaid: from.hoursPaid,
      hoursWorked: from.hoursWorked,
      rateMinor: from.rateMinor,
      amountMinor: l.minor,
      gstMinor: refundGstMinor(l.minor, from.currency),
      status: "rolled_over",
      parentId: from.id,
      resolvedBy: from.resolvedBy,
      resolvedAt: from.resolvedAt,
    });
  }
  await recordAdminAudit(
    tx,
    { adminId: SURPLUS_ACTOR, action: "credit.applied", targetType: "order", targetId: order.id, meta: { employerId: order.employerId, uses: plan.apply, leftover: plan.leftover, currency: order.currency } },
    { strict: true },
  );
}

/** Pending surplus rows, for the admin badge. */
export async function pendingCreditCount(): Promise<number> {
  const [row] = await getDb().select({ value: sql<number>`count(*)::int` }).from(schema.employerCredits).where(eq(schema.employerCredits.status, "pending"));
  return Number(row?.value ?? 0);
}
