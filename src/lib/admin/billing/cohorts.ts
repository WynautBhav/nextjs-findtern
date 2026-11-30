import { toInrMinor } from "../money.ts";
import { DRIVE_WAIVER_GATEWAY, isMoneyReceived } from "../revenue.ts";

/**
 * Billing cohorts: every student, employer order and college seat batch lands in exactly one slice, so a chart's
 * slices always sum to its total. First matching rule wins (the order below IS the precedence). Pure: no DB.
 */

// ------------------------------------------------------------------ students

export const STUDENT_COHORTS = ["college", "waived", "promo", "full", "unpaid"] as const;
export type StudentCohort = (typeof STUDENT_COHORTS)[number];

export const STUDENT_COHORT_LABEL: Record<StudentCohort, string> = {
  college: "College-sourced",
  waived: "100% waived",
  promo: "Promo / discounted",
  full: "Full paid",
  unpaid: "Not paid yet",
};

/** College membership routes that mean a college or its placement officer brought the student in (college_memberships.verified_by). */
export const COLLEGE_SOURCED_ROUTES = ["tpo", "drive_code", "college_code", "promo"] as const;

export type StudentPaymentFact = { status: string; gateway: string | null; amountMinor: number; currency: string | null; raw?: unknown };

export type StudentFacts = {
  /** Every intern_payments row of the student. */
  payments: readonly StudentPaymentFact[];
  /** Legacy `extra_data.payment.isPaid` flag, with no payment row behind it. */
  flagPaid: boolean;
  /** The amount the legacy flag recorded (minor units, INR), when it recorded one. */
  flagAmountMinor?: number;
  /** college_memberships.verified_by of the student's live (not left) membership, if any. */
  collegeRoute?: string | null;
  /** The standard activation fee in INR minor units (platform setting `intern_activation_fee_minor`; never a literal here). */
  fullFeeInrMinor: number;
};

const paidRows = (f: StudentFacts) => f.payments.filter((p) => p.status === "paid");

/** What the student paid in INR minor units: money received only (waiver rows add nothing), USD at ₹100/$. */
export function studentPaidInrMinor(f: StudentFacts): number {
  const rows = paidRows(f);
  if (rows.length === 0) return f.flagPaid ? Math.max(0, f.flagAmountMinor ?? 0) : 0;
  return rows.filter(isMoneyReceived).reduce((n, p) => n + toInrMinor(p.amountMinor, p.currency), 0);
}

/** Has the activation fee been settled, in any way (paid, waived, covered by a college, marked paid)? */
export const studentSettled = (f: StudentFacts) => paidRows(f).length > 0 || f.flagPaid;

const collegeCovered = (f: StudentFacts) =>
  paidRows(f).some((p) => p.gateway === DRIVE_WAIVER_GATEWAY || (p.raw as { collegePromo?: unknown } | null | undefined)?.collegePromo === true) ||
  (f.collegeRoute != null && (COLLEGE_SOURCED_ROUTES as readonly string[]).includes(f.collegeRoute));

/**
 * Precedence: not settled → "unpaid"; then college-sourced (the college brought or covered the student, whatever they
 * paid); then ₹0 received → "waived" (a full-waiver code, a ₹0 order, or marked paid with nothing recorded); then
 * less than the standard fee → "promo"; else "full". The four paid cohorts partition the settled students.
 */
export function classifyStudent(f: StudentFacts): StudentCohort {
  if (!studentSettled(f)) return "unpaid";
  if (collegeCovered(f)) return "college";
  const paid = studentPaidInrMinor(f);
  if (paid <= 0) return "waived";
  return paid < f.fullFeeInrMinor ? "promo" : "full";
}

// ------------------------------------------------------------------ employer orders

export const ORDER_COHORTS = ["refunded", "waived", "promo", "full", "unpaid"] as const;
export type OrderCohort = (typeof ORDER_COHORTS)[number];

export const ORDER_COHORT_LABEL: Record<OrderCohort, string> = {
  refunded: "Refunded",
  waived: "100% waived",
  promo: "Promo / discounted",
  full: "Paid in full",
  unpaid: "Not paid",
};

/** Precedence: not paid → "unpaid"; money back → "refunded"; a full-waiver or ₹0 order → "waived"; a promo discount → "promo"; else "full". */
export function classifyOrder(o: { status: string; refundedMinor: number; waived: boolean; discountMinor: number; promoCode: string | null }): OrderCohort {
  if (o.status !== "paid") return "unpaid";
  if (o.refundedMinor > 0) return "refunded";
  if (o.waived) return "waived";
  if (o.discountMinor > 0 || o.promoCode) return "promo";
  return "full";
}

// ------------------------------------------------------------------ college seat batches

export const BATCH_COHORTS = ["void", "pending", "drive", "seats"] as const;
export type BatchCohort = (typeof BATCH_COHORTS)[number];

export const BATCH_COHORT_LABEL: Record<BatchCohort, string> = {
  void: "Void",
  pending: "Awaiting payment",
  drive: "Drive orders",
  seats: "Seat purchases",
};

/** Precedence: void; not paid → "pending"; paid for a drive order → "drive"; else a paid seat purchase. */
export function classifyBatch(b: { status: string; driveOrderId: string | null }): BatchCohort {
  if (b.status === "void") return "void";
  if (b.status !== "paid") return "pending";
  return b.driveOrderId ? "drive" : "seats";
}
