import { heldProposalIds, ON_HOLD_REFUSAL } from "@/lib/moderation/hold";
import { randomUUID } from "node:crypto";

import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { withLock, type Tx } from "@/lib/advisory-lock";
import { getDb, schema } from "@/lib/db";
import { paymentIndexRefusal } from "@/lib/dues";
import { creditForCheckout, creditStillFree, type CheckoutCredit } from "@/lib/employer-credit-server";
import { hireGateLines, profileCompleteForHire, profileIncompleteBody } from "@/lib/hire-gate";
import { requireMutation } from "@/lib/guards-mutation";
import { assertProposalActionable } from "@/lib/projects/takedown-guard-server";
import { CANDIDATE_UNAVAILABLE } from "@/lib/candidate-hold";
import { lineHeldByOtherHire, openProposalsWithDues, payableCheckout, payGateRefusalFor, payRequestRefusal, type PayableLine, type PayGateRefusal } from "@/lib/employer-payable";
import { expireStaleEmployerOrders, legacyOrderRaw, OPEN_ORDER_MINUTES, orderProposalIds, settleEmployerOrder } from "@/lib/payments";
import { TAKEDOWN_BLOCKS, takedownCheckedLineIds } from "@/lib/projects/takedown";
import { isFullWaiver, WAIVER_GATEWAY, waiverPromoRaw } from "@/lib/full-waiver";
import { orderModeProblem } from "@/lib/order-mode";
import { checkoutProductMinor } from "@/lib/promo-rules";
import { isWaiverCode, promoHoldRefusal, promoRefusal, quotePromoGuarded } from "@/lib/promo";
import { createOrder, paymentsAreFree, razorpayKeyId, testPayEnabled } from "@/lib/razorpay";

const bodySchema = z.object({
  currency: z.enum(["INR", "USD"], { error: "Pick INR or USD." }).default("INR"),
  /** One hire per payment (legacy checkout). */
  proposalIds: z.array(z.string().min(1), { error: "Pay for one hire at a time" }).length(1, "Pay for one hire at a time"),
  /** How a new hire is paid: "postpaid" (hiring fee + Month 1 now, each later month as it falls due, score 6+) or the whole engagement "upfront". A running placement always pays its due month. */
  mode: z.enum(["upfront", "monthly", "postpaid"], { error: "Choose how to pay." }).default("upfront"),
  /** The month being paid: payments already made for this hire (0 = first). A stale second submit names a month that is already paid. */
  paymentIndex: z.number({ error: "This page is out of date. Refresh and try again." }).int().min(0),
  promoCode: z.string({ error: "Enter a valid promo code." }).trim().min(1, "Enter a valid promo code.").optional(),
  /** e2e only: settle at the real amount without Razorpay. Refused with 403 unless testPayEnabled() (test hosts only). */
  testPay: z.boolean().optional(),
}, { error: "Something is wrong with this payment request. Refresh the page and try again." });

type Db = ReturnType<typeof getDb>;

/**
 * Why a new order can't open right now, or null. An unpaid order from the last
 * 30 minutes already covers one of these: finish or close that one first, so
 * the same hire, or the same due month from a second tab (EMH-26), can't be
 * paid twice. A use of a promo code is recorded only when an order is paid, so
 * an open order already holding the code would let a one-time code discount
 * two hires. Runs on the db for a quick refusal, and again on the locking
 * transaction in `openOrder`.
 */
async function openConflict(q: Db | Tx, employerId: string, proposalIds: string[], promoCode?: string): Promise<string | null> {
  const since = new Date(Date.now() - OPEN_ORDER_MINUTES * 60_000);
  const recent = await q
    .select({ raw: schema.employerPayments.raw })
    .from(schema.employerPayments)
    .where(and(eq(schema.employerPayments.employerId, employerId), eq(schema.employerPayments.status, "created"), gte(schema.employerPayments.createdAt, since)));
  const busy = new Set(recent.flatMap((r) => orderProposalIds(r.raw)));
  // EMH-35: "processing" is legacy's mark for an offer whose checkout is
  // open on the legacy site; a recent one is a payment in flight there.
  const inFlight = await q
    .select({ id: schema.proposals.id })
    .from(schema.proposals)
    .where(
      and(
        eq(schema.proposals.employerId, employerId),
        inArray(schema.proposals.id, proposalIds),
        eq(schema.proposals.status, "processing"),
        gte(schema.proposals.updatedAt, since),
      ),
    );
  if (proposalIds.some((pid) => busy.has(pid)) || inFlight.length > 0) {
    return "A payment for this is already open. Finish it or wait a few minutes.";
  }
  if (promoCode && recent.some((r) => (r.raw as { promo?: { promoCode?: string } } | null)?.promo?.promoCode === promoCode)) {
    return "This code is on a payment that's still open. Finish that payment, or wait 30 minutes for it to close.";
  }
  return null;
}

const NO_CREDIT: CheckoutCredit = { appliedMinor: 0, uses: [] };

type Refusal = { error: string; code?: "listing_taken_down" | PayGateRefusal["code"] };

/**
 * Check and insert as one step per employer, so two requests at once (a double
 * click, two tabs) can't both pass the check and open two orders. Only database
 * work runs inside the lock, on `tx`: a second pool connection or a gateway
 * call here would hold the lock while waiting. Returns the refusal, or null
 * once the order row is in.
 */
async function openOrder(
  employerId: string,
  paying: PayableLine[],
  promoCode: string | undefined,
  row: typeof schema.employerPayments.$inferInsert,
  credit: CheckoutCredit = NO_CREDIT,
): Promise<Refusal | null> {
  return withLock(`employer-pay:${employerId}`, async (tx): Promise<Refusal | null> => {
    const conflict = await openConflict(tx, employerId, paying.map((l) => l.id), promoCode);
    if (conflict) return { error: conflict };
    // The credit this order was priced with must still be free: another open order may have taken it since.
    if (!(await creditStillFree(tx, employerId, row.currency ?? "INR", credit))) return { error: "Your credit balance changed. Refresh the page and pay again." };
    // A capped code whose last uses sit on other accounts' open payments is refused (consume on paid, hold while open).
    if (promoCode) {
      const held = await promoHoldRefusal(tx, promoCode, employerId);
      if (held) return { error: held };
    }
    // Takedown re-check for the new-hire lines, under a shared lock on the project rows (id order).
    // The admin takedown holds FOR UPDATE on the project, so it either committed before this read
    // (seen here) or waits until this order is committed, and then sees it and leaves the offer.
    // Only the project rows are locked, never proposals, so this cannot deadlock with the takedown.
    const hireIds = takedownCheckedLineIds(paying);
    if (hireIds.length > 0) {
      // Every project row is read (and so locked), not only taken-down ones: a lock on the rows that
      // match a takenDownAt filter would leave a live project unlocked for the takedown to race.
      const projects = await tx
        .select({ takenDownAt: schema.projects.takenDownAt })
        .from(schema.projects)
        .innerJoin(schema.proposals, eq(schema.proposals.projectId, schema.projects.id))
        .where(inArray(schema.proposals.id, hireIds))
        .orderBy(schema.projects.id)
        .for("share", { of: schema.projects });
      if (projects.some((p) => p.takenDownAt)) return { error: TAKEDOWN_BLOCKS.pay, code: "listing_taken_down" };
    }
    // Expiry and the CGPA check, re-read under the lock. The list was priced before it: an offer whose start date began, or whose
    // candidate's CGPA is still being checked, is refused here whatever the client was shown. openConflict above found no open
    // order, so nothing freezes expiry. Settlement (payments.ts) is untouched: an order opened before the start still hires when
    // it is paid after it.
    const gate = await payGateRefusalFor(tx, employerId, paying.map((l) => l.id));
    if (gate) return gate;
    // The offers were priced before the lock. A request ahead of this one may
    // have paid them since (they read paid, not open), so confirm each is still
    // what was owed: an accepted hire, or the same month due as when priced.
    const { open, dues } = await openProposalsWithDues(tx, employerId);
    const alreadyPaid = paying.some((l) =>
      l.due
        ? dues.get(l.id)?.monthsPaid !== l.due.monthsPaid
        : !open.some((p) => p.id === l.id && (p.status === "accepted" || p.status === "processing")),
    );
    if (alreadyPaid) return { error: "This was already paid. Refresh the page to see it under Orders." };
    const [payment] = await tx.insert(schema.employerPayments).values(row).returning({ id: schema.employerPayments.id });
    // Which offers this order covers, as rows the database can check (migration 0061); the notes keep the gateway's copy.
    const covered = [...new Set(orderProposalIds(row.raw))];
    if (covered.length) await tx.insert(schema.employerPaymentProposals).values(covered.map((proposalId) => ({ paymentId: payment.id, proposalId }))).onConflictDoNothing();
    return null;
  });
}

/** An order that never settles is closed, or it would block the next try for 30 minutes. The status guard leaves one alone once it has been paid. */
function closeOrder(employerId: string, orderId: string) {
  return getDb()
    .update(schema.employerPayments)
    .set({ status: "failed" })
    .where(and(eq(schema.employerPayments.orderId, orderId), eq(schema.employerPayments.employerId, employerId), eq(schema.employerPayments.status, "created")));
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["employer"], ownerId: id });
  if (!guard.ok) return guard.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const { currency } = parsed.data;
  if (parsed.data.testPay && !testPayEnabled()) return NextResponse.json({ error: "Test payments are off" }, { status: 403 });
  for (const pid of parsed.data.proposalIds) {
    const td = await assertProposalActionable(pid, id);
    if (!td.ok) return td.response;
  }

  // Amount is recomputed from the accepted offers; the client never sends it.
  const checkout = await payableCheckout(id, { proposalIds: parsed.data.proposalIds, mode: parsed.data.mode });
  const { lines } = checkout;
  // Expired (start date passed unpaid) or waiting on the CGPA check: refused with a code the page can act on, never a generic 400.
  const held = await payRequestRefusal(getDb(), id, checkout, parsed.data.proposalIds);
  if (held) return NextResponse.json(held, { status: 409 });
  const paying = lines.filter((l) => l.currency === currency);
  if (paying.length === 0) return NextResponse.json({ error: "There is nothing to pay on this offer right now. Refresh the page." }, { status: 400 });
  // A taken-down listing freezes its unpaid internship offers. A due month, or the fee of a full-time
  // offer the intern already accepted (that acceptance was the hire), is not new business and still goes through.
  const hireIds = takedownCheckedLineIds(paying);
  if (hireIds.length > 0) {
    const down = await getDb()
      .select({ id: schema.proposals.id })
      .from(schema.proposals)
      .innerJoin(schema.projects, eq(schema.projects.id, schema.proposals.projectId))
      .where(and(inArray(schema.proposals.id, hireIds), isNotNull(schema.projects.takenDownAt)))
      .limit(1);
    if (down[0]) return NextResponse.json({ error: TAKEDOWN_BLOCKS.pay, code: "listing_taken_down" }, { status: 409 });
  }
  // A new hire on an offer that is on hold (the intern's account is frozen) waits; a due month of a running hire keeps going.
  if (hireIds.length > 0 && (await heldProposalIds(getDb(), hireIds)).size > 0) return NextResponse.json(ON_HOLD_REFUSAL, { status: 409 });
  // Never re-price a repeat submit as the next month: refuse when the month asked for is not the one due.
  const wrongMonth = paymentIndexRefusal(paying, parsed.data.paymentIndex);
  if (wrongMonth) return NextResponse.json({ error: wrongMonth }, { status: 409 });
  // An incomplete profile cannot be hired, so no order opens for it: before any gateway call, and before the waiver branch below
  // settles one with no payment at all. Every new hire, full-time included (settlement marks it Hired); a due month is a hire that
  // already happened. Settlement is deliberately not gated: by then money has been taken.
  for (const line of hireGateLines(paying)) {
    const hire = await profileCompleteForHire(getDb(), line.internId);
    if (!hire.ok) return NextResponse.json(profileIncompleteBody("employer", hire.missing, paying.length > 1 ? line.internInitials : null), { status: 409 });
  }
  // One internship at a time: an offer accepted before the candidate was hired elsewhere must not become a second paid
  // placement. Only a running hire of a DIFFERENT company refuses; nothing about it is revealed.
  if (await lineHeldByOtherHire(getDb(), id, hireGateLines(paying))) {
    return NextResponse.json(CANDIDATE_UNAVAILABLE, { status: 409 });
  }
  // Pay-at-start monthly gone, postpaid for a score under 6 or full-time, promo with monthly payment (order-mode.ts).
  // A full-waiver code works on every pay plan; any other code only on upfront (the rule is unchanged for them).
  const waiverCode = parsed.data.promoCode ? await isWaiverCode(parsed.data.promoCode) : false;
  const modeCheck = orderModeProblem({ mode: parsed.data.mode, paying, hasPromo: Boolean(parsed.data.promoCode) && !waiverCode });
  if (!modeCheck.ok) return NextResponse.json({ error: modeCheck.error }, { status: modeCheck.status });
  const mode = modeCheck.mode;

  if (paying.some((l) => l.charge.totalMinor <= 0)) {
    return NextResponse.json({ error: "One of these offers has no amount to pay. Edit it before checking out." }, { status: 400 });
  }
  // Abandoned orders older than 30 minutes close as "failed" (DB-05), for
  // every company: one small UPDATE, and nobody else sweeps them.
  await expireStaleEmployerOrders();
  // The quick refusal; `openOrder` repeats it under the lock.
  const early = await openConflict(getDb(), id, paying.map((l) => l.id));
  if (early) return NextResponse.json({ error: early }, { status: 409 });

  // What the offers cost before any promo; the charge itself is `amountMinor`.
  const listMinor = paying.reduce((s, l) => s + l.charge.totalMinor, 0);
  const discountMinor = paying.reduce((s, l) => s + l.charge.discountMinor, 0);
  let amountMinor = listMinor;
  let promo: { promoCode: string; discountMinor: number } | null = null;
  let waiver: ReturnType<typeof waiverPromoRaw> | null = null;
  if (parsed.data.promoCode) {
    // The one-time hiring fee is never discounted by an ordinary code (bug sheet 23 Oct); a full-waiver code takes it too.
    const feeMinor = paying.reduce((s, l) => s + l.charge.perHireMinor, 0);
    const quote = await quotePromoGuarded(req, id, { code: parsed.data.promoCode, subjectId: id, orderMinor: amountMinor, currency, audience: "employer", undiscountableMinor: feeMinor, productMinor: checkoutProductMinor(paying) }, { redeem: true });
    if (!quote.ok) return promoRefusal(quote);
    promo = { promoCode: quote.promo.code, discountMinor: quote.discountMinor };
    if (isFullWaiver(quote.promo)) waiver = waiverPromoRaw({ code: quote.promo.code, promoCodeId: quote.promo.id, waivedMinor: quote.discountMinor });
    amountMinor = quote.payableMinor;
  }
  // A full waiver is the only code that may bring the order to nothing; for any other code a zero total is refused as before.
  if (amountMinor <= 0 && !waiver) return NextResponse.json({ error: "Nothing payable" }, { status: 400 });
  // Rolled-over timesheet surplus comes off this payment, server side, once (owner, 1 Dec 2026; lib/employer-credit.ts).
  // Settlement marks it used. Not on a full waiver (nothing is charged) or in free test mode.
  const credit = waiver || (paymentsAreFree() && !parsed.data.testPay) ? NO_CREDIT : await creditForCheckout(getDb(), id, currency, amountMinor);
  amountMinor -= credit.appliedMinor;
  const creditRaw = credit.appliedMinor > 0 ? { credit } : {};

  // Same notes the legacy app writes, so either app can settle the order.
  const notes = {
    employerId: id,
    purpose: "employer_checkout",
    proposalIds: paying.map((l) => l.id),
    // Legacy's word for paid in full is "total"; it reads anything else as
    // still owing and would offer to charge the months again (EMH-25).
    // "hiring_fee" is the first payment of a post-paid hire (billing-plan.ts).
    paymentMode: mode === "monthly" ? "monthly" : mode === "postpaid" ? "hiring_fee" : "total",
    dueProposalIds: paying.filter((l) => l.due).map((l) => l.id),
    // The one-time hiring fee charged on each line (0 when its band is free). Invoices and ledgers read this, so a later admin switch never alters a paid order.
    perHireFeeMinor: Object.fromEntries(paying.filter((l) => !l.due).map((l) => [l.id, l.charge.perHireMinor])),
    // The upfront discount taken off each line's monthly charges (lib/upfront-discount.ts). The ledger and invoices read this, so a later rule change never alters a paid order.
    ...(mode === "upfront" && paying.some((l) => l.charge.discountMinor > 0)
      ? { upfrontDiscountMinor: Object.fromEntries(paying.filter((l) => !l.due && l.charge.discountMinor > 0).map((l) => [l.id, l.charge.discountMinor])) }
      : {}),
    // A post-paid first payment also covers Month 1. A separate list, never dueProposalIds: settlement hires only ids that are not due (payments.ts).
    firstMonthProposalIds: mode === "postpaid" ? paying.filter((l) => !l.due).map((l) => l.id) : [],
    // The month each due line was priced for; settlement flags the order when the hire has moved on since.
    dueMonths: Object.fromEntries(paying.filter((l) => l.due).map((l) => [l.id, l.due!.monthsPaid + 1])),
    // DB-07: legacy admin shows computedAmountMinor as the order amount, so
    // it is what is charged (0 for a free test order, net of any promo).
    computedAmountMinor: paymentsAreFree() && !parsed.data.testPay ? 0 : amountMinor,
    listAmountMinor: listMinor,
    ...(credit.appliedMinor > 0 ? { creditAppliedMinor: credit.appliedMinor } : {}),
    discountAmountMinor: discountMinor + (promo?.discountMinor ?? 0),
  };
  // Full waiver: nothing to pay, so there is no Razorpay order and no popup. The order is recorded and settled straight away through
  // the same settlement a paid order uses (hire, notifications, monthly dues), which locks the code, consumes its use once and audits it.
  if (waiver) {
    const orderId = `waiver_${randomUUID()}`;
    const refused = await openOrder(id, paying, promo?.promoCode, {
      employerId: id,
      gateway: WAIVER_GATEWAY,
      orderId,
      amountMinor: 0,
      currency,
      status: "created",
      raw: { notes, order: legacyOrderRaw({ id: orderId, amountMinor: 0, currency, notes }), promo: waiver },
    });
    if (refused) return NextResponse.json(refused, { status: 409 });
    const settled = await settleEmployerOrder({ orderId, paymentId: orderId, employerId: id }).catch(async (e) => {
      await closeOrder(id, orderId);
      throw e;
    });
    if (!settled.ok) {
      await closeOrder(id, orderId);
      return NextResponse.json({ error: settled.error }, { status: settled.status });
    }
    return NextResponse.json({ free: true, waived: true });
  }
  // Credit covers the whole payment: nothing to charge, so no Razorpay order. Settled through the same settlement as a paid order.
  if (credit.appliedMinor > 0 && amountMinor === 0) {
    const orderId = `credit_${randomUUID()}`;
    const refused = await openOrder(id, paying, promo?.promoCode, {
      employerId: id,
      gateway: "credit",
      orderId,
      amountMinor: 0,
      currency,
      status: "created",
      raw: { notes, order: legacyOrderRaw({ id: orderId, amountMinor: 0, currency, notes }), ...creditRaw, ...(promo ? { promo } : {}) },
    }, credit);
    if (refused) return NextResponse.json(refused, { status: 409 });
    const settled = await settleEmployerOrder({ orderId, paymentId: orderId, employerId: id }).catch(async (e) => {
      await closeOrder(id, orderId);
      throw e;
    });
    if (!settled.ok) {
      await closeOrder(id, orderId);
      return NextResponse.json({ error: settled.error }, { status: settled.status });
    }
    return NextResponse.json({ free: true, credit: credit.appliedMinor });
  }
  // Test mode, or the testPay flag: record the order and settle it straight
  // away, through the same settlement as a real payment (hire, notifications,
  // monthly dues). Free mode charges 0; testPay keeps the real amount.
  if (paymentsAreFree() || parsed.data.testPay) {
    const testPay = Boolean(parsed.data.testPay);
    const charged = testPay ? amountMinor : 0;
    const orderId = `${testPay ? "test" : "free_test"}_${randomUUID()}`;
    const refused = await openOrder(id, paying, promo?.promoCode, {
      employerId: id,
      gateway: testPay ? "test" : "free",
      orderId,
      amountMinor: charged,
      currency,
      status: "created",
      raw: { notes, order: legacyOrderRaw({ id: orderId, amountMinor: charged, currency, notes }), testMode: true, ...creditRaw, ...(promo ? { promo } : {}) },
    }, credit);
    if (refused) return NextResponse.json(refused, { status: 409 });
    // An order that never settles is closed, or it would block the next try for 30 minutes.
    // The status guard leaves one alone once it has been paid.
    const close = () =>
      getDb()
        .update(schema.employerPayments)
        .set({ status: "failed" })
        .where(and(eq(schema.employerPayments.orderId, orderId), eq(schema.employerPayments.employerId, id), eq(schema.employerPayments.status, "created")));
    const settled = await settleEmployerOrder({ orderId, paymentId: orderId, employerId: id }).catch(async (e) => {
      await close();
      throw e;
    });
    if (!settled.ok) {
      await close();
      return NextResponse.json({ error: settled.error }, { status: settled.status });
    }
    return NextResponse.json({ free: true });
  }

  try {
    // The gateway call comes first, outside the lock. A request that loses the
    // race leaves a Razorpay order nobody pays, which costs nothing.
    const order = await createOrder({ amountMinor, currency, receipt: `employer_${id.slice(0, 8)}_${Date.now().toString(36)}`, notes });
    const refused = await openOrder(id, paying, promo?.promoCode, {
      employerId: id,
      orderId: order.id,
      amountMinor,
      currency,
      status: "created",
      raw: { notes, order: legacyOrderRaw({ id: order.id, amountMinor, currency, notes }), ...creditRaw, ...(promo ? { promo } : {}) },
    }, credit);
    if (refused) return NextResponse.json(refused, { status: 409 });
    return NextResponse.json({ orderId: order.id, amount: amountMinor, currency, keyId: razorpayKeyId() });
  } catch (e: unknown) {
    console.error("[employer/payment/razorpay/order]", e);
    return NextResponse.json({ error: "Payments are unavailable right now. Try again shortly." }, { status: 503 });
  }
}
