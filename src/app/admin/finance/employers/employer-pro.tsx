import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerProTable } from "@/components/admin/finance/employer-pro-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { addMoney, formatMoneyTotal, NO_MONEY } from "@/lib/admin/billing/currency";
import { employerTabItems, financeHref } from "@/lib/admin/finance/contract";
import { proStatusOf, type ProTableRow } from "@/lib/admin/finance/employer-pro-table";
import { loadEmployerProTable } from "@/lib/admin/finance/employer-pro-load";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { istToday } from "@/lib/subscription/grant";
import { GrantAccessButton } from "@/app/admin/subscriptions/subscription-actions";

/** The header's one line: active (and how many end within the renewal window), expired, revoked, and what was paid without GST. */
function finding(rows: ProTableRow[], enabled: boolean): string {
  const n = { active: 0, expired: 0, revoked: 0 };
  let paid = NO_MONEY;
  for (const r of rows) {
    n[proStatusOf(r)] += 1;
    paid = addMoney(paid, r.feeExGstMinor ?? 0, r.currency);
  }
  const ending = rows.filter((r) => r.status === "expiring").length;
  return `${n.active} active${ending ? ` (${ending} ending soon)` : ""} · ${n.expired} expired · ${n.revoked} revoked · ${formatMoneyTotal(paid, "split")} paid without GST${enabled ? "" : " · Pro sales are switched off"}`;
}

/** Billing › Employers › Findtern Pro (owner brief, 4 Dec 2026): every Pro subscription, with Extend and Revoke. */
export async function EmployerPro() {
  const [data, session] = await Promise.all([loadEmployerProTable().catch((e) => (console.error("[finance/employers] pro load", e), null)), getSession()]);
  const mayWrite = allows(session?.permissions, ["transactions:write"]);
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={data ? finding(data.rows, data.enabled) : undefined} />
      <ViewTabs label="Employer billing" active="pro" items={employerTabItems()} />
      {/* Give Pro to a company that has none yet (moved here with the old Subscriptions page, which now opens this tab). */}
      {mayWrite ? (
        <div className="flex justify-end">
          <GrantAccessButton />
        </div>
      ) : null}
      {data ? (
        <EmployerProTable rows={data.rows} today={istToday()} canWrite={mayWrite} />
      ) : (
        <Panel>
          <AdminLoadError what="Findtern Pro" retryHref={financeHref("employers", { view: "pro" })} />
        </Panel>
      )}
    </div>
  );
}
