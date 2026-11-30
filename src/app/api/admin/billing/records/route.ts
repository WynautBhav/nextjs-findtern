import { NextResponse } from "next/server";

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
    return out ? NextResponse.json(out) : NextResponse.json({ error: "Unknown list" }, { status: 400 });
  } catch (error) {
    console.error("[admin/billing/records] failed", error);
    return NextResponse.json({ error: "The list could not be loaded." }, { status: 500 });
  }
}
