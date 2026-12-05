import { and, inArray, sql } from "drizzle-orm";

import { getDb, hasDb, schema } from "@/lib/db";
import { isTestEmployer, TEST_EMPLOYER_ID } from "@/lib/admin/scope";
import { SETTLED_STATUSES } from "@/lib/refund-accounting";
import { getEmployerSubscriptionConfig, getEmployerSubscriptionOverrides } from "@/lib/platform-settings";
import { buildSubscriptionRows, subscriptionSummary, type SubscriptionRow, type SubscriptionSummary } from "@/lib/subscription/admin-list";

/** More than the platform will have for a long time; keeps the read bounded. */
const MAX_PAYMENTS = 5000;

/** Every employer that has bought or been granted Findtern Pro, as the admin list shows them. Throws when the database does (the page shows its error state). */
export async function loadSubscriptionRows(now: Date = new Date()): Promise<{ rows: SubscriptionRow[]; enabled: boolean; summary: SubscriptionSummary }> {
  if (!hasDb()) throw new Error("no database");
  const db = getDb();
  const [settled, config, overrides] = await Promise.all([
    db
      .select({ id: schema.employerPayments.id, employerId: schema.employerPayments.employerId, orderId: schema.employerPayments.orderId, gateway: schema.employerPayments.gateway, status: schema.employerPayments.status, amountMinor: schema.employerPayments.amountMinor, currency: schema.employerPayments.currency, paidAt: schema.employerPayments.paidAt, raw: schema.employerPayments.raw, invoiceNumber: schema.employerPayments.invoiceNumber })
      .from(schema.employerPayments)
      .where(and(inArray(schema.employerPayments.status, SETTLED_STATUSES), sql`${schema.employerPayments.raw}->>'kind' = 'employer_subscription'`))
      .limit(MAX_PAYMENTS),
    getEmployerSubscriptionConfig(),
    getEmployerSubscriptionOverrides(),
  ]);
  const ids = [...new Set([...settled.map((p) => p.employerId), ...Object.keys(overrides)])];
  const employers = ids.length
    ? await db.select({ id: schema.employers.id, name: schema.employers.companyName, companyEmail: schema.employers.companyEmail, gstNumber: schema.employers.gstNumber, state: schema.employers.state, country: schema.employers.country, city: schema.employers.city, billingPincode: schema.employers.billingPincode }).from(schema.employers).where(inArray(schema.employers.id, ids))
    : [];
  const rows = buildSubscriptionRows({ employers, payments: settled, overrides, config, now });
  const testIds = new Set(employers.filter(isTestEmployer).map((e) => e.id));
  testIds.add(TEST_EMPLOYER_ID);
  return { rows, enabled: config.enabled, summary: subscriptionSummary(rows, settled, now, employers, testIds) };
}
