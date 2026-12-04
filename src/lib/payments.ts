import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { emails } from "@/lib/emails";
import { formatMoney } from "@/lib/format";
import { employerNames, internFirstName, notify } from "@/lib/notify";
import { parseOffer } from "@/lib/offer";
import { applyPendingRatings } from "@/lib/admin/score-live";
import { recordPromoUse } from "@/lib/promo";
import { redeemWaiverInTx, WaiverRefused } from "@/lib/full-waiver-settle";
import { waiverFlagOf, waiverOrderProblem } from "@/lib/full-waiver";
import { SEATS_USED_UP } from "@/lib/promo-rules";
import { PROMO_CONSENT_VERSION } from "@/lib/college/promo-consent";
import { consentProblem, membershipFromPromo, promoConsentHash } from "@/lib/college/promo-membership";
import { assignInvoiceNumber } from "@/lib/invoice-number";
import { internInvoiceNumbered } from "@/lib/intern-invoice";
import { invoiceBuyerPatch } from "@/lib/invoice-buyer";
import { monthMismatches } from "@/lib/billing-plan";
import { consumeOrderCredits } from "@/lib/employer-credit-server";
import { orderProposalIds } from "@/lib/order-ids";
import { recordAdminAudit } from "@/lib/admin/audit";
import { hireAuditEntry } from "@/lib/hire-audit";
import { isSubscriptionOrderRaw } from "@/lib/employer-subscription";
import { isManualInvoiceRaw, notManualInvoice } from "@/lib/payroll-invoice";
import { proGrantOrderId, proGrantRow, proposalsEarningPro } from "@/lib/full-time-pro";
import { notifySubscriptionStarted } from "@/lib/subscription/notify";
import { paidAmountProblem, planAmountMismatch, planDuplicatePayment, type AmountProblem, type GatewayPaid } from "@/lib/payment-flags";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

/**
 * Settling a paid Razorpay order. Called by the checkout verify routes and by
 * the webhook, so each step is idempotent: whichever arrives second is a no-op.
 */

export { orderProposalIds };

type Raw = Record<string, unknown> | null | undefined;

/** Of those, the monthly instalments of placements that are already hired. */
export function orderDueIds(raw: Raw): string[] {
  const r = (raw ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const due = (r.notes ?? r.order?.notes ?? {}).dueProposalIds;
  return Array.isArray(due) ? due.map((v) => String(v ?? "").trim()).filter(Boolean) : [];
}

/** How long an unpaid checkout order stays open. */
export const OPEN_ORDER_MINUTES = 30;

/**
 * Is a payment for this proposal open right now? The checkout keeps an
 * unpaid order for 30 minutes; changing the offer under it would bill (or
 * hire on) terms the employer is no longer offering.
 */
export async function hasOpenOrderFor(employerId: string, proposalId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ raw: schema.employerPayments.raw })
    .from(schema.employerPayments)
    .where(
      and(
        eq(schema.employerPayments.employerId, employerId),
        eq(schema.employerPayments.status, "created"),
        gte(schema.employerPayments.createdAt, new Date(Date.now() - OPEN_ORDER_MINUTES * 60_000)),
      ),
    );
  return rows.some((r) => orderProposalIds(r.raw).includes(proposalId));
}

/**
 * DB-05: legacy never stores an unpaid order, and its admin counts every
 * "created" row as billed. An order still unpaid after 30 minutes is closed
 * as "failed", a status legacy knows ("cancelled" is not one). Settlement
 * still accepts a late capture: it flips any unpaid row to paid.
 */
export async function expireStaleEmployerOrders(employerId?: string): Promise<number> {
  const rows = await getDb()
    .update(schema.employerPayments)
    .set({ status: "failed" })
    .where(
      and(
        employerId ? eq(schema.employerPayments.employerId, employerId) : undefined,
        eq(schema.employerPayments.status, "created"),
        lt(schema.employerPayments.createdAt, new Date(Date.now() - OPEN_ORDER_MINUTES * 60_000)),
        notManualInvoice(schema.employerPayments.raw),
      ),
    )
    .returning({ id: schema.employerPayments.id });
  return rows.length;
}

/**
 * DB-04: the legacy admin Companies list reads the order from `raw.order`
 * alone; without it a new-app order counts against every hire of the company.
 * Same keys the legacy order route stores (Razorpay's order object).
 */
export function legacyOrderRaw(order: { id: string; amountMinor: number; currency: string; notes: Record<string, unknown> }) {
  return { id: order.id, amount: order.amountMinor, currency: order.currency, notes: order.notes };
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
const GATEWAY_ACTOR = "system:razorpay";
/** What a receipt email says in place of "₹0.00" for an order a full-waiver code completed. */
const WAIVED_LABEL = "Complimentary (full waiver)";
/** What settle hands back when the gateway's amount is not the order's: the webhook acknowledges it, accounts see the flag. */
const MISMATCH = { ok: false, status: 409, code: "amount_mismatch", error: "The amount paid does not match this order" } as const;

/**
 * Writes a payment flag (a refused amount, a duplicate payment) into the order's `raw` and the audit log, in
 * one transaction. The row is locked first, so a second event for the same order reads the first one's flag.
 * Returns false when there was nothing to add (a replay).
 */
async function flagPayment(
  tx: Tx,
  kind: "employer" | "intern",
  id: string,
  action: "payment.duplicate_flagged" | "payment.amount_mismatch",
  plan: (row: { status: string; paymentId: string | null; raw: Raw }) => { raw: Record<string, unknown> } | null,
  meta: Record<string, unknown>,
): Promise<boolean> {
  const table = kind === "employer" ? schema.employerPayments : schema.internPayments;
  const [row] = await tx.select({ status: table.status, paymentId: table.paymentId, raw: table.raw }).from(table).where(eq(table.id, id)).for("update");
  const next = row ? plan(row) : null;
  if (!next) return false;
  await tx.update(table).set({ raw: next.raw }).where(eq(table.id, id));
  await recordAdminAudit(tx, { adminId: GATEWAY_ACTOR, action, targetType: kind === "employer" ? "employer_payments" : "intern_payments", targetId: id, meta }, { strict: true });
  console.error(`[payments] ${kind} payment ${id}: ${action}`);
  return true;
}

const mismatchMeta = (orderId: string, paymentId: string, p: AmountProblem) => ({ orderId, paymentId, reason: p.reason, expectedMinor: p.expectedMinor, paidMinor: p.paidMinor, expectedCurrency: p.expectedCurrency, paidCurrency: p.paidCurrency });

function promoOf(raw: Raw) {
  const r = (raw ?? {}) as { promoCode?: string; discountMinor?: number; promo?: { promoCode?: string; discountMinor?: number } };
  const code = r.promo?.promoCode ?? r.promoCode;
  return code ? { code, discountMinor: r.promo?.discountMinor ?? r.discountMinor ?? 0 } : null;
}

export async function settleEmployerOrder(input: {
  orderId: string;
  paymentId: string;
  signature?: string;
  employerId?: string;
  /** What the gateway says was paid (the webhook has it; the checkout callback does not). Compared with the order's own amount. */
  paid?: GatewayPaid;
}): Promise<{ ok: true; hired: number } | { ok: false; status: number; error: string; code?: string }> {
  const db = getDb();
  const [order] = await db
    .select()
    .from(schema.employerPayments)
    .where(
      and(
        eq(schema.employerPayments.orderId, input.orderId),
        input.employerId ? eq(schema.employerPayments.employerId, input.employerId) : undefined,
      ),
    )
    .limit(1);
  if (!order) return { ok: false, status: 404, error: "Unknown order" };
  // A payroll invoice is paid by wire and recorded by staff (admin invoices route); a gateway event never settles it.
  if (isManualInvoiceRaw(order.raw)) return { ok: false, status: 409, error: "This invoice is not a checkout order" };
  // A full-waiver mark only belongs on a zero-amount waiver order (no Razorpay money behind it, nothing to be signed): never settle anything else as free.
  const waiverBad = waiverOrderProblem(order);
  if (waiverBad) return { ok: false, status: 409, error: waiverBad };
  const waived = waiverFlagOf(order.raw) !== null;
  // Never settle on a number we did not charge: a signed event for another amount or currency is refused and flagged.
  const problem = input.paid ? paidAmountProblem(order, input.paid) : null;
  if (problem) {
    await db.transaction((tx) =>
      flagPayment(tx, "employer", order.id, "payment.amount_mismatch", (row) => planAmountMismatch(row.raw, input.paymentId, problem, new Date()), mismatchMeta(input.orderId, input.paymentId, problem)),
    );
    return MISMATCH;
  }
  // Verify and the webhook can arrive together: only the one that flips the
  // row to paid goes on to hire and notify. Every write commits with the
  // claim or not at all, so a failure leaves the order open for the retry.
  const ids = orderProposalIds(order.raw);
  const dueIds = new Set(orderDueIds(order.raw));
  const hireIds = ids.filter((pid) => !dueIds.has(pid));
  const hired = await db.transaction(async (tx) => {
    const claimed = await tx
      .update(schema.employerPayments)
      .set({ paymentId: input.paymentId, signature: input.signature ?? order.signature, status: "paid", paidAt: new Date() })
      .where(and(eq(schema.employerPayments.id, order.id), ne(schema.employerPayments.status, "paid")))
      .returning({ id: schema.employerPayments.id });
    if (claimed.length === 0) {
      // Already paid. The same payment again is a replay; a different payment id is money taken twice for one order.
      await flagPayment(tx, "employer", order.id, "payment.duplicate_flagged", (row) => planDuplicatePayment(row, input.paymentId, input.paid ?? {}, new Date()), { orderId: input.orderId, paymentId: input.paymentId, amountMinor: order.amountMinor, currency: order.currency });
      return null;
    }
    // A free (test-mode) order is not a sale, so it takes no invoice number.
    if (order.amountMinor > 0) await assignInvoiceNumber("employer", order.id, new Date(), tx);
    // Freeze the buyer block (country, state and GSTIN decide GST) on every paid order, once: a later
    // profile edit, even India <-> abroad, can never change an invoice that is already out.
    const [buyer] = await tx.select().from(schema.employers).where(eq(schema.employers.id, order.employerId)).limit(1);
    await tx
      .update(schema.employerPayments)
      .set({ raw: sql`coalesce(${schema.employerPayments.raw}, '{}'::jsonb) || ${JSON.stringify(invoiceBuyerPatch(buyer))}::jsonb` })
      .where(and(eq(schema.employerPayments.id, order.id), sql`not (coalesce(${schema.employerPayments.raw}, '{}'::jsonb) ? 'invoiceBuyer')`));

    // Rolled-over timesheet surplus this order took off its price is marked used by it, once (lib/employer-credit-server.ts).
    await consumeOrderCredits(tx, order);

    const promo = promoOf(order.raw);
    if (waived) {
      // The code's row is locked and every check repeated; a refusal rolls this whole claim back (the order stays unpaid, the code unspent).
      await redeemWaiverInTx(tx, { kind: "employer", paymentRowId: order.id, orderId: input.orderId, accountId: order.employerId, currency: order.currency, raw: order.raw });
    } else if (promo) {
      // A ₹0 order (credit, test) with a product code is refused when its last use is gone; a paid order is never refused. Rolls the claim back.
      const use = await recordPromoUse({ code: promo.code, subjectId: order.employerId, orderId: input.orderId, discountMinor: promo.discountMinor, enforceCap: order.amountMinor === 0, productOnly: true }, tx);
      if (use.capped) throw new WaiverRefused(use.refused ?? "Promo code exhausted");
    }

    // Only the proposals this order paid for become hires. A month's instalment
    // for a running placement (dueProposalIds) is already hired: it is paid,
    // not hired again, and must not count as a missing hire.
    // Lock the rows in id order first (the takedown and the accept take theirs in id order), so a
    // takedown running at the same time cannot deadlock with a multi-offer settlement.
    if (hireIds.length > 1) {
      await tx
        .select({ id: schema.proposals.id })
        .from(schema.proposals)
        .where(and(eq(schema.proposals.employerId, order.employerId), inArray(schema.proposals.id, hireIds)))
        .orderBy(schema.proposals.id)
        .for("update");
    }
    const hired = hireIds.length === 0 ? [] : await tx
      .update(schema.proposals)
      .set({ status: "hired", hiredAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(schema.proposals.employerId, order.employerId),
          inArray(schema.proposals.id, hireIds),
          inArray(schema.proposals.status, ["accepted", "processing"]),
        ),
      )
      .returning({ id: schema.proposals.id, internId: schema.proposals.internId, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency });
    // Same transaction as the status change: a hire without its audit row rolls the settlement back.
    for (const h of hired) {
      await recordAdminAudit(tx, hireAuditEntry({ employerId: order.employerId, orderId: input.orderId, paymentRowId: order.id }, h), { strict: true });
    }
    // A USD full-time hire (payroll run by Findtern) includes a year of Findtern Pro: a free paid subscription row,
    // once per proposal, so it stacks after any Pro the company has. Amount 0, so it takes no invoice number.
    for (const proposalId of proposalsEarningPro(hired)) {
      const [have] = await tx.select({ id: schema.employerPayments.id }).from(schema.employerPayments).where(eq(schema.employerPayments.orderId, proGrantOrderId(proposalId))).limit(1);
      if (!have) await tx.insert(schema.employerPayments).values(proGrantRow(order.employerId, proposalId, new Date()));
    }
    // A month paid out of turn (the hire's paid months are not the due month - 1, e.g. two
    // checkouts for the same month) is still recorded as paid; accounts review it.
    const others = dueIds.size === 0
      ? []
      : await tx
          .select({ status: schema.employerPayments.status, raw: schema.employerPayments.raw, paidAt: schema.employerPayments.paidAt })
          .from(schema.employerPayments)
          .where(and(eq(schema.employerPayments.employerId, order.employerId), eq(schema.employerPayments.status, "paid"), ne(schema.employerPayments.id, order.id)));
    const wrongMonth = monthMismatches(order.raw, others);
    if (hired.length < hireIds.length || wrongMonth.length > 0) {
      // Paid for proposals that were withdrawn or already paid in between:
      // flag the order so accounts can refund the difference.
      const needsReview =
        hired.length < hireIds.length
          ? { reason: "not_all_hired", expected: hireIds.length, hired: hired.length, ...(wrongMonth.length ? { monthMismatch: wrongMonth } : {}) }
          : { reason: "month_mismatch", lines: wrongMonth };
      await tx
        .update(schema.employerPayments)
        // Merge in SQL: the `order.raw` read above predates the invoice snapshot.
        .set({ raw: sql`coalesce(${schema.employerPayments.raw}, '{}'::jsonb) || ${JSON.stringify({ needsReview })}::jsonb` })
        .where(eq(schema.employerPayments.id, order.id));
      console.error(`[payments] order ${input.orderId}: needs review (${needsReview.reason})`);
    }
    // EMB-26: once hired, the candidate leaves every shortlist of this company
    // (legacy removed them from all its carts), so the cart count stays true.
    if (hired.length > 0) {
      await tx
        .delete(schema.employerCartItems)
        .where(
          and(
            eq(schema.employerCartItems.employerId, order.employerId),
            inArray(schema.employerCartItems.internId, hired.map((p) => p.internId)),
          ),
        );
    }
    // Legacy routes.ts:15658: a hired intern's onboarding status moves to
    // "Onboarding" until they are set up with the company.
    for (const p of hired) {
      const [ob] = await tx
        .select({ id: schema.internOnboarding.id, extraData: schema.internOnboarding.extraData })
        .from(schema.internOnboarding)
        .where(eq(schema.internOnboarding.userId, p.internId))
        .orderBy(...latestOnboardingOrder(schema.internOnboarding))
        .limit(1);
      if (!ob) continue;
      await tx
        .update(schema.internOnboarding)
        .set({ extraData: { ...((ob.extraData ?? {}) as Record<string, unknown>), onboardingStatus: "Onboarding", isOnboarded: false } })
        .where(eq(schema.internOnboarding.id, ob.id));
    }
    return hired;
  }).catch((e) => (e instanceof WaiverRefused ? e : Promise.reject(e)));
  if (hired instanceof WaiverRefused) return { ok: false, status: 409, error: hired.message };
  // A Findtern Pro subscription has no proposals: nothing was hired, and the receipt says what was bought. `hired` is null on a replay.
  if (hired && ids.length === 0 && isSubscriptionOrderRaw(order.raw)) {
    await notifySubscriptionStarted(order, waived);
    return { ok: true, hired: 0 };
  }
  if (!hired || ids.length === 0) return { ok: true, hired: 0 };

  const { contact, company } = await employerNames(order.employerId);
  const roles = await db
    .select({ id: schema.proposals.id, offer: schema.proposals.offerDetails, currency: schema.proposals.currency })
    .from(schema.proposals)
    .where(inArray(schema.proposals.id, ids));
  const roleOf = (pid: string) => {
    const r = roles.find((x) => x.id === pid);
    return (r && parseOffer(r.offer, r.currency).roleTitle) || "your internship";
  };
  await notify({
    to: { type: "employer", id: order.employerId },
    type: "payment_completed",
    title: "Payment received",
    message:
      hireIds.length === 0
        ? "Monthly payment received."
        : hired.length === hireIds.length
          ? `Payment received. ${hired.length} hire${hired.length === 1 ? "" : "s"} confirmed.`
          : `Payment received. ${hired.length} of ${hireIds.length} hires confirmed; our team will contact you about the rest.`,
    data: { orderId: input.orderId },
    dedupeKey: `payment_completed_${input.orderId}`,
    email: emails.employerPaymentReceived({
      employerName: contact,
      role:
        hireIds.length === 0
          ? ids.length === 1 ? `this month of ${roleOf(ids[0])}` : `this month of ${ids.length} placements`
          : hired.length === 1 ? roleOf(hired[0].id) : `${hired.length} hires`,
      amount: waived ? WAIVED_LABEL : formatMoney(order.amountMinor, order.currency, { zeroLabel: false }),
    }),
  });
  for (const p of hired) {
    await notify({
      to: { type: "intern", id: p.internId },
      type: "proposal_hired",
      title: "You are hired",
      message: "Payment is complete and your offer is now a hire. Timesheets open for your first period.",
      data: { proposalId: p.id },
      dedupeKey: `hired_${p.id}`,
      email: emails.hireConfirmed({ internName: await internFirstName(p.internId), companyName: company, role: roleOf(p.id) }),
    });
  }

  // Full-time hires also get the hiring-fee receipt (legacy routes.ts:15806).
  for (const p of hired) {
    const r = roles.find((x) => x.id === p.id);
    const offer = r ? parseOffer(r.offer, r.currency) : null;
    if (!offer?.fullTime) continue;
    const [intern] = await db
      .select({ first: schema.users.firstName, last: schema.users.lastName })
      .from(schema.users)
      .where(eq(schema.users.id, p.internId))
      .limit(1);
    const candidate = `${intern?.first ?? ""} ${intern?.last ?? ""}`.trim() || "Candidate";
    await notify({
      to: { type: "employer", id: order.employerId },
      type: "full_time_fee_paid",
      title: "Hiring fee received",
      message: `Full-time hiring fee received for ${candidate}.`,
      data: { proposalId: p.id, orderId: input.orderId },
      dedupeKey: `full_time_fee_paid:${p.id}`,
      email: emails.fullTimeFeePaid({
        employerName: contact,
        candidate,
        role: roleOf(p.id),
        ctc: offer.fullTime.annualCtcMinor ? formatMoney(offer.fullTime.annualCtcMinor, offer.currency, { zeroLabel: false }) : "As per offer",
        // One order can pay for several hires; the total is only this hire's when it is the only one.
        amount: hired.length === 1 ? formatMoney(order.amountMinor, order.currency, { zeroLabel: false }) : "Included in this order",
      }),
    });
  }
  return { ok: true, hired: hired.length };
}

class SettleRefused extends Error {
  constructor(message: string = SEATS_USED_UP) {
    super(message);
  }
}

/** The code is the proof: verify the student with that college and record the 18+ consent, in the settlement's transaction. */
async function verifyByCollegeCode(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], userId: string, collegeId: string) {
  const [existing] = await tx.select().from(schema.collegeMemberships).where(eq(schema.collegeMemberships.userId, userId)).limit(1);
  const [college] = await tx.select({ name: schema.colleges.name }).from(schema.colleges).where(eq(schema.colleges.id, collegeId)).limit(1);
  const [consent] = await tx
    .insert(schema.collegeConsents)
    .values({ userId, collegeId, noticeVersion: PROMO_CONSENT_VERSION, noticeHash: promoConsentHash(college?.name ?? "your college"), purposes: ["college_code_verification"], declaredAdult: true })
    .returning({ id: schema.collegeConsents.id });
  const values = { ...membershipFromPromo(existing ?? null, collegeId), consentId: consent.id };
  await tx
    .insert(schema.collegeMemberships)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: schema.collegeMemberships.userId, set: { ...values, joinedAt: sql`now()` } });
  await tx.delete(schema.collegePresence).where(eq(schema.collegePresence.userId, userId));
}

/**
 * Marks the intern activation fee paid, in both places the apps look:
 * the intern_payments row and the legacy `extraData.payment.isPaid` flag.
 */
export async function settleInternOrder(input: {
  orderId: string;
  paymentId: string;
  signature?: string;
  internId?: string;
  paid?: GatewayPaid;
}): Promise<{ ok: true } | { ok: false; status: number; error: string; code?: string }> {
  const db = getDb();
  const [payment] = await db
    .select()
    .from(schema.internPayments)
    .where(
      and(
        eq(schema.internPayments.orderId, input.orderId),
        input.internId ? eq(schema.internPayments.internId, input.internId) : undefined,
      ),
    )
    .limit(1);
  if (!payment) return { ok: false, status: 404, error: "Unknown order" };
  const waiverBad = waiverOrderProblem(payment);
  if (waiverBad) return { ok: false, status: 409, error: waiverBad };
  const waived = waiverFlagOf(payment.raw) !== null;
  const problem = input.paid ? paidAmountProblem(payment, input.paid) : null;
  if (problem) {
    await db.transaction((tx) =>
      flagPayment(tx, "intern", payment.id, "payment.amount_mismatch", (row) => planAmountMismatch(row.raw, input.paymentId, problem, new Date()), mismatchMeta(input.orderId, input.paymentId, problem)),
    );
    return MISMATCH;
  }
  // The claim, its invoice number and the promo use commit together, so a
  // failure leaves the order open for the retry; notify only after commit.
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.internPayments)
      .set({ paymentId: input.paymentId, signature: input.signature ?? payment.signature, status: "paid", paidAt: new Date(), updatedAt: new Date() })
      .where(and(eq(schema.internPayments.id, payment.id), ne(schema.internPayments.status, "paid")))
      .returning({ id: schema.internPayments.id });
    if (rows.length === 0) {
      await flagPayment(tx, "intern", payment.id, "payment.duplicate_flagged", (row) => planDuplicatePayment(row, input.paymentId, input.paid ?? {}, new Date()), { orderId: input.orderId, paymentId: input.paymentId, amountMinor: payment.amountMinor, currency: payment.currency });
      return false;
    }
    // A ₹0 activation made free by a promo or waiver is still a numbered invoice (the shared GST serial); test mode and college codes
    // are not. The serial is taken after the promo use below, because the promo row is what says whether the code is a college's.
    let collegeId: string | null = null;
    const promo = promoOf(payment.raw);
    if (waived) {
      await redeemWaiverInTx(tx, { kind: "intern", paymentRowId: payment.id, orderId: input.orderId, accountId: payment.internId, currency: payment.currency, raw: payment.raw });
    } else if (promo) {
      const use = await recordPromoUse({ code: promo.code, subjectId: payment.internId, orderId: input.orderId, discountMinor: promo.discountMinor, enforceCap: payment.amountMinor === 0 }, tx);
      // Throwing rolls back the claim above too, so the seat and the order stay unspent.
      if (use.capped) throw new SettleRefused(use.refused);
      collegeId = use.collegeId ?? null;
      if (use.collegeId) {
        if (consentProblem((payment.raw as { declaredAdult?: unknown } | null)?.declaredAdult)) throw new SettleRefused(consentProblem(false)!);
        await verifyByCollegeCode(tx, payment.internId, use.collegeId);
      }
    }
    if (internInvoiceNumbered(payment.amountMinor, payment.raw, collegeId)) await assignInvoiceNumber("intern", payment.id, new Date(), tx);
    return true;
  }).catch((e) => (e instanceof SettleRefused || e instanceof WaiverRefused ? e : Promise.reject(e)));
  if (claimed instanceof SettleRefused || claimed instanceof WaiverRefused) return { ok: false, status: 409, error: claimed.message };
  if (claimed === true) {
    await notify({
      to: { type: "intern", id: payment.internId },
      type: "payment_completed",
      title: "Profile activated",
      message: "Your payment is received. Your AI interview is unlocked.",
      dedupeKey: `activation_${input.orderId}`,
      email: emails.activationPaid({
        internName: await internFirstName(payment.internId),
        amount: waived ? WAIVED_LABEL : formatMoney(payment.amountMinor, payment.currency, { zeroLabel: false }),
      }),
    });
  }
  await markInternPaidFlag(payment.internId, { orderId: input.orderId, paymentId: input.paymentId });
  await applyPendingRatings(payment.internId).catch((e) => console.error("[settleInternOrder] pending ratings", e));
  return { ok: true };
}

/**
 * Legacy `extraData.payment` (routes.ts:14882): besides the flag, the order,
 * the promo and the three amounts, read from the intern_payments row.
 */
async function paymentRecord(orderId: string | undefined): Promise<Record<string, unknown>> {
  if (!orderId) return {};
  const db = getDb();
  const [row] = await db
    .select({ amountMinor: schema.internPayments.amountMinor, gateway: schema.internPayments.gateway, raw: schema.internPayments.raw })
    .from(schema.internPayments)
    .where(eq(schema.internPayments.orderId, orderId))
    .limit(1);
  if (!row) return {};
  const promo = promoOf(row.raw);
  const free = orderId.startsWith("free_");
  const discount = promo?.discountMinor ?? 0;
  return {
    gateway: free ? "free" : row.gateway,
    promoCode: promo?.code ?? null,
    originalAmountMinor: row.amountMinor + discount,
    discountAmountMinor: discount,
    finalAmountMinor: row.amountMinor,
  };
}

export async function markInternPaidFlag(internId: string, ref: { orderId?: string; paymentId?: string } = {}) {
  const db = getDb();
  const [row] = await db
    .select({ id: schema.internOnboarding.id, extraData: schema.internOnboarding.extraData })
    .from(schema.internOnboarding)
    .where(eq(schema.internOnboarding.userId, internId))
    .orderBy(...latestOnboardingOrder(schema.internOnboarding))
    .limit(1);
  if (!row) return;
  const extra = (row.extraData ?? {}) as Record<string, unknown>;
  const current = (extra.payment ?? {}) as Record<string, unknown>;
  if (current.isPaid === true) return;
  const record = await paymentRecord(ref.orderId);
  await db
    .update(schema.internOnboarding)
    .set({ extraData: { ...extra, payment: { ...current, isPaid: true, paidAt: new Date().toISOString(), ...record, ...ref } } })
    .where(eq(schema.internOnboarding.id, row.id));
}

/** Paid if either app says so. Pass a transaction to read inside it. */
/**
 * `isInternPaid` for a caller that already holds the intern's onboarding `extra_data` (the profile page loads the row for
 * other reasons): one statement (the payment row) instead of two in sequence. The legacy flag is read exactly as below.
 */
export async function isInternPaidGiven(internId: string, extraData: unknown | Promise<unknown>): Promise<boolean> {
  // The payment read starts before `extraData` has resolved, so the two overlap.
  const paidRows = getDb()
    .select({ id: schema.internPayments.id })
    .from(schema.internPayments)
    .where(and(eq(schema.internPayments.internId, internId), eq(schema.internPayments.status, "paid")))
    .limit(1);
  const [[paid], extra] = await Promise.all([paidRows, extraData]);
  if (paid) return true;
  const flag = (extra as Record<string, any> | null)?.payment?.isPaid; // eslint-disable-line @typescript-eslint/no-explicit-any
  return flag === true || flag === "true";
}

export async function isInternPaid(internId: string, db: ReturnType<typeof getDb> | Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0] = getDb()): Promise<boolean> {
  const [paid] = await db
    .select({ id: schema.internPayments.id })
    .from(schema.internPayments)
    .where(and(eq(schema.internPayments.internId, internId), eq(schema.internPayments.status, "paid")))
    .limit(1);
  if (paid) return true;
  const [row] = await db
    .select({ extraData: schema.internOnboarding.extraData })
    .from(schema.internOnboarding)
    .where(eq(schema.internOnboarding.userId, internId))
    .orderBy(...latestOnboardingOrder(schema.internOnboarding))
    .limit(1);
  // Same rule as feePaidSql: boolean true or the string "true" (SQL `->>` reads both as 'true').
  const flag = (row?.extraData as Record<string, any> | null)?.payment?.isPaid; // eslint-disable-line @typescript-eslint/no-explicit-any
  return flag === true || flag === "true";
}

/** What the intern actually paid for activation (the row the invoice and email use), or null when no paid row exists. */
export async function internPaidMinor(internId: string): Promise<number | null> {
  const [paid] = await getDb()
    .select({ amountMinor: schema.internPayments.amountMinor })
    .from(schema.internPayments)
    .where(and(eq(schema.internPayments.internId, internId), eq(schema.internPayments.status, "paid")))
    .limit(1);
  return paid?.amountMinor ?? null;
}

/** Tell the intern a payout landed (in-app + email). Safe to call twice. */
export async function notifyStipendPaid(payoutId: string) {
  const db = getDb();
  const [p] = await db.select().from(schema.internPayouts).where(eq(schema.internPayouts.id, payoutId)).limit(1);
  if (!p || p.status !== "paid" || p.kind === "payroll") return; // payroll salary is not a stipend: no stipend notice
  // A completion bonus has no placement link in raw (stipend code must not match it); its hire is bonusProposalId.
  const proposalId = typeof p.raw?.proposalId === "string" ? p.raw.proposalId : p.bonusProposalId;
  let role = "your internship";
  if (proposalId) {
    const [pr] = await db
      .select({ offer: schema.proposals.offerDetails, currency: schema.proposals.currency })
      .from(schema.proposals)
      .where(eq(schema.proposals.id, proposalId))
      .limit(1);
    role = (pr && parseOffer(pr.offer, pr.currency).roleTitle) || role;
  }
  const amount = formatMoney(p.amountMinor, p.currency, { zeroLabel: false });
  if (p.kind === "completion_bonus") {
    await notify({
      to: { type: "intern", id: p.internId },
      type: "completion_bonus_paid",
      title: "Completion bonus transferred",
      message: `${amount} completion bonus has been sent to your bank account.`,
      data: { payoutId },
      dedupeKey: `completion_bonus_paid:${payoutId}`,
      email: emails.completionBonusPaid({ internName: await internFirstName(p.internId), role, amount }),
    });
    return;
  }
  await notify({
    to: { type: "intern", id: p.internId },
    type: "stipend_paid",
    title: "Stipend transferred",
    message: `${amount} has been sent to your bank account.`,
    data: { payoutId },
    // Legacy key format; both apps share the notifications table.
    dedupeKey: `stipend_paid:${payoutId}`,
    email: emails.stipendTransferred({ internName: await internFirstName(p.internId), role, amount }),
  });
}
