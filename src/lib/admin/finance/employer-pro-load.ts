import { inArray, not } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { phoneText } from "@/lib/admin/contacts";
import { realEmployers, TEST_EMPLOYER_ID } from "@/lib/admin/scope";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import { withLastPayment, type ProTableRow } from "@/lib/admin/finance/employer-pro-table";

/**
 * Billing › Employers › Findtern Pro: every company that bought or was granted Pro (the Subscriptions list's rows, one
 * source), test companies left out, with the company's phone added.
 */
export async function loadEmployerProTable(now: Date = new Date()): Promise<{ rows: ProTableRow[]; enabled: boolean }> {
  const db = getDb();
  const [{ rows: subs, enabled }, tests] = await Promise.all([loadSubscriptionRows(now), db.select({ id: schema.employers.id }).from(schema.employers).where(not(realEmployers()))]);
  const test = new Set([TEST_EMPLOYER_ID, ...tests.map((t) => t.id)]);
  const real = subs.filter((s) => !test.has(s.employerId));
  const ids = real.map((r) => r.employerId);
  const phones = ids.length ? await db.select({ id: schema.employers.id, cc: schema.employers.countryCode, phone: schema.employers.phoneNumber }).from(schema.employers).where(inArray(schema.employers.id, ids)) : [];
  const phoneOf = new Map(phones.map((p) => [p.id, phoneText(p.cc, p.phone)]));
  return { rows: real.map((r) => ({ ...withLastPayment(r), phone: phoneOf.get(r.employerId) ?? null })), enabled };
}
