import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyBatch, classifyOrder, classifyStudent, STUDENT_COHORTS, studentPaidInrMinor, type StudentFacts } from "./cohorts.ts";

const FEE = 249_900;
const base = (over: Partial<StudentFacts> = {}): StudentFacts => ({ payments: [], flagPaid: false, fullFeeInrMinor: FEE, ...over });
const paid = (amountMinor: number, extra: Record<string, unknown> = {}) => ({ status: "paid", gateway: "razorpay", amountMinor, currency: "INR", ...extra });

test("no settled payment is 'unpaid', a created checkout is still unpaid", () => {
  assert.equal(classifyStudent(base()), "unpaid");
  assert.equal(classifyStudent(base({ payments: [{ status: "created", gateway: "razorpay", amountMinor: FEE, currency: "INR" }] })), "unpaid");
});

test("full fee (or more) is 'full', less but above zero is 'promo', zero is 'waived'", () => {
  assert.equal(classifyStudent(base({ payments: [paid(FEE)] })), "full");
  assert.equal(classifyStudent(base({ payments: [paid(FEE + 100)] })), "full");
  assert.equal(classifyStudent(base({ payments: [paid(FEE - 1)] })), "promo");
  assert.equal(classifyStudent(base({ payments: [paid(50_000)] })), "promo");
  assert.equal(classifyStudent(base({ payments: [paid(0)] })), "waived");
  assert.equal(classifyStudent(base({ payments: [paid(0, { gateway: "promo_full_waiver" })] })), "waived");
});

test("the fee is an input: the same payment is 'full' at one fee and 'promo' at a higher one", () => {
  assert.equal(classifyStudent(base({ payments: [paid(250_000)], fullFeeInrMinor: 250_000 })), "full");
  assert.equal(classifyStudent(base({ payments: [paid(250_000)], fullFeeInrMinor: 300_000 })), "promo");
});

test("college-sourced wins over every money cohort", () => {
  assert.equal(classifyStudent(base({ payments: [paid(0, { gateway: "college_drive" })] })), "college");
  assert.equal(classifyStudent(base({ payments: [paid(0, { raw: { collegePromo: true } })] })), "college");
  assert.equal(classifyStudent(base({ payments: [paid(FEE)], collegeRoute: "tpo" })), "college");
  assert.equal(classifyStudent(base({ payments: [paid(0)], collegeRoute: "drive_code" })), "college");
  // a roster / email-domain match only verifies membership: it does not make the college the source
  assert.equal(classifyStudent(base({ payments: [paid(FEE)], collegeRoute: "roster" })), "full");
  assert.equal(classifyStudent(base({ payments: [paid(FEE)], collegeRoute: "email_domain" })), "full");
});

test("a college-sourced student who has not settled is still 'unpaid'", () => {
  assert.equal(classifyStudent(base({ collegeRoute: "tpo" })), "unpaid");
});

test("USD payments are compared in INR at ₹100/$ and several paid rows add up", () => {
  assert.equal(studentPaidInrMinor(base({ payments: [{ status: "paid", gateway: "razorpay", amountMinor: 2_500, currency: "USD" }] })), 250_000);
  assert.equal(classifyStudent(base({ payments: [{ status: "paid", gateway: "razorpay", amountMinor: 2_500, currency: "USD" }] })), "full");
  assert.equal(classifyStudent(base({ payments: [paid(100_000), paid(149_900)] })), "full");
});

test("legacy flag with nothing recorded is 'waived'; with an amount it is classified by it", () => {
  assert.equal(classifyStudent(base({ flagPaid: true })), "waived");
  assert.equal(classifyStudent(base({ flagPaid: true, flagAmountMinor: FEE })), "full");
  assert.equal(classifyStudent(base({ flagPaid: true, flagAmountMinor: 100_000 })), "promo");
});

test("cohorts are exclusive and sum to the total over a mixed population (more than one student per cohort)", () => {
  const pop: StudentFacts[] = [
    base(), base(), base({ payments: [{ status: "failed", gateway: "razorpay", amountMinor: FEE, currency: "INR" }] }),
    base({ payments: [paid(FEE)] }), base({ payments: [paid(FEE)] }), base({ payments: [paid(FEE)] }),
    base({ payments: [paid(100_000)] }), base({ payments: [paid(100_000)] }),
    base({ payments: [paid(0, { gateway: "promo_full_waiver" })] }), base({ flagPaid: true }),
    base({ payments: [paid(0, { gateway: "college_drive" })] }), base({ payments: [paid(FEE)], collegeRoute: "tpo" }), base({ payments: [paid(0)], collegeRoute: "college_code" }),
  ];
  const counts = Object.fromEntries(STUDENT_COHORTS.map((c) => [c, 0])) as Record<string, number>;
  for (const s of pop) counts[classifyStudent(s)] += 1;
  assert.deepEqual(counts, { college: 3, waived: 2, promo: 2, full: 3, unpaid: 3 });
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), pop.length);
});

test("employer orders: unpaid, refunded, waived, promo, full in that precedence", () => {
  const o = { status: "paid", refundedMinor: 0, waived: false, discountMinor: 0, promoCode: null as string | null };
  assert.equal(classifyOrder({ ...o, status: "created" }), "unpaid");
  assert.equal(classifyOrder({ ...o, status: "created", refundedMinor: 5 }), "unpaid");
  assert.equal(classifyOrder({ ...o, refundedMinor: 5, waived: true, discountMinor: 9 }), "refunded");
  assert.equal(classifyOrder({ ...o, waived: true, discountMinor: 9 }), "waived");
  assert.equal(classifyOrder({ ...o, discountMinor: 9 }), "promo");
  assert.equal(classifyOrder({ ...o, promoCode: "SAVE" }), "promo");
  assert.equal(classifyOrder(o), "full");
});

test("college batches: void, pending, drive order, seat purchase", () => {
  assert.equal(classifyBatch({ status: "void", driveOrderId: "d1" }), "void");
  assert.equal(classifyBatch({ status: "pending", driveOrderId: null }), "pending");
  assert.equal(classifyBatch({ status: "paid", driveOrderId: "d1" }), "drive");
  assert.equal(classifyBatch({ status: "paid", driveOrderId: null }), "seats");
});
