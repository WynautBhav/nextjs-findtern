import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { phoneText } from "@/lib/admin/contacts";
import { getDb, schema } from "@/lib/db";

import { buildTab, pageOf } from "@/lib/admin/billing/load";
import { BILLING_TABS, type BillingTab } from "@/lib/admin/billing/types";
import { requireMutation } from "@/lib/guards-mutation";

/** One drill-down list of the Billing page (a KPI card, a chart slice, a source). Admin only; transactions:read via the proxy rule. */
export async function GET(req: Request) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") as BillingTab;
  const view = (url.searchParams.get("view") ?? "").slice(0, 40);
  if (!BILLING_TABS.includes(tab)) return NextResponse.json({ error: "Unknown tab" }, { status: 400 });
  const per = Math.min(50, Math.max(5, Number(url.searchParams.get("per")) || 10));
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  try {
    const out = pageOf(await buildTab(tab), view, (url.searchParams.get("q") ?? "").slice(0, 100), page, per);
    if (!out) return NextResponse.json({ error: "Unknown list" }, { status: 400 });
    return NextResponse.json({ ...out, rows: await withPhones(out.rows) });
  } catch (error) {
    console.error("[admin/billing/records] failed", error);
    return NextResponse.json({ error: "The list could not be loaded." }, { status: 500 });
  }
}

/** A phone for every person or company line of this one page (their email is the line's subtitle), in two small queries. Behind the admin guard above. */
async function withPhones<T extends { subtitle: string; phone?: string | null }>(rows: T[]): Promise<T[]> {
  const emails = [...new Set(rows.map((r) => r.subtitle).filter((s) => s.includes("@")))];
  if (!emails.length) return rows.map((r) => (r.subtitle === "-" ? { ...r, phone: null } : r));
  const db = getDb();
  const [users, employers] = await Promise.all([
    db.select({ email: schema.users.email, cc: schema.users.countryCode, phone: schema.users.phoneNumber }).from(schema.users).where(inArray(schema.users.email, emails)),
    db.select({ email: schema.employers.companyEmail, cc: schema.employers.countryCode, phone: schema.employers.phoneNumber }).from(schema.employers).where(inArray(schema.employers.companyEmail, emails)),
  ]);
  const phoneOf = new Map([...employers, ...users].map((r) => [r.email.toLowerCase(), phoneText(r.cc, r.phone)]));
  return rows.map((r) => (r.subtitle.includes("@") || r.subtitle === "-" ? { ...r, phone: phoneOf.get(r.subtitle.toLowerCase()) ?? null } : r));
}
