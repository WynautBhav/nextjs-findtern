import { sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { PRICING_DEFAULTS } from "@/lib/pricing-config";
import { getInternActivationFeeMinor } from "@/lib/platform-settings";
import { classifyStudent, type StudentFacts } from "@/lib/admin/billing/cohorts";
import { legacyFeeFlag } from "@/lib/admin/fee-flag";
import { collegeRouteOf, paidByOf, type AdminInvoiceRow } from "@/lib/admin/invoice-rows";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

/**
 * Marks each intern invoice row with who covered the fee (Self / College / Promo / Waived) and the college's name, by
 * Billing's own student rule (`classifyStudent`) over the same facts Billing's Intern tab reads: every payment row of the
 * student (college waivers included), the legacy paid flag, the live college membership and the standard fee.
 */
export async function withFeeRoutes(rows: AdminInvoiceRow[]): Promise<AdminInvoiceRow[]> {
  const db = getDb();
  const [payments, onboarding, memberships, colleges, feeSetting] = await Promise.all([
    db
      .select({ internId: schema.internPayments.internId, status: schema.internPayments.status, gateway: schema.internPayments.gateway, amountMinor: schema.internPayments.amountMinor, currency: schema.internPayments.currency, raw: schema.internPayments.raw })
      .from(schema.internPayments),
    db
      .select({ userId: schema.internOnboarding.userId, payment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'` })
      .from(schema.internOnboarding)
      .orderBy(...latestOnboardingOrder(schema.internOnboarding)),
    db
      .select({ userId: schema.collegeMemberships.userId, collegeId: schema.collegeMemberships.collegeId, verifiedBy: schema.collegeMemberships.verifiedBy })
      .from(schema.collegeMemberships)
      .where(sql`${schema.collegeMemberships.leftAt} IS NULL`),
    db.select({ id: schema.colleges.id, name: schema.colleges.name }).from(schema.colleges),
    getInternActivationFeeMinor().catch(() => NaN),
  ]);
  const fullFeeInrMinor = Number.isFinite(feeSetting) && feeSetting > 0 ? feeSetting : PRICING_DEFAULTS.activationFeeInrMinor;
  const flagOf = new Map<string, Record<string, unknown> | null>();
  for (const o of onboarding) if (!flagOf.has(o.userId)) flagOf.set(o.userId, o.payment);
  const payOf = new Map<string, typeof payments>();
  for (const p of payments) payOf.set(p.internId, [...(payOf.get(p.internId) ?? []), p]);
  const routeOf = new Map(memberships.map((m) => [m.userId, m]));
  const collegeName = new Map(colleges.map((c) => [c.id, c.name]));

  return rows.map((r) => {
    const flag = flagOf.get(r.partyId) ?? null;
    const flagAmount = Number((flag as { finalAmountMinor?: unknown; amountMinor?: unknown } | null)?.finalAmountMinor ?? (flag as { amountMinor?: unknown } | null)?.amountMinor ?? 0);
    const membership = routeOf.get(r.partyId);
    const facts: StudentFacts = {
      payments: (payOf.get(r.partyId) ?? []).map((p) => ({ status: p.status, gateway: p.gateway, amountMinor: p.amountMinor, currency: p.currency, raw: p.raw })),
      flagPaid: legacyFeeFlag({ payment: flag }),
      flagAmountMinor: Number.isFinite(flagAmount) ? flagAmount : 0,
      collegeRoute: membership?.verifiedBy ?? null,
      fullFeeInrMinor,
    };
    const cohort = classifyStudent(facts);
    return {
      ...r,
      paidBy: paidByOf(cohort),
      collegeName: cohort === "college" && membership ? (collegeName.get(membership.collegeId) ?? null) : null,
      collegeRoute: cohort === "college" ? collegeRouteOf(membership?.verifiedBy, payOf.get(r.partyId) ?? []) : null,
    };
  });
}
