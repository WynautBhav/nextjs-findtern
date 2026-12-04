import { asc } from "drizzle-orm";

import { EmployerPromoTable } from "@/components/admin/finance/employer-promo-table";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { employerLeadTabs, financeHref, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import { loadEmployerPromos } from "@/lib/admin/finance/employer-promo-load";
import { allows } from "@/lib/admin/permissions";
import { realEmployers } from "@/lib/admin/scope";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { todayIst } from "@/lib/offer";

/** The one line under the title: how many codes work now, and how many are past. */
const finding = (active: number, past: number) =>
  active + past === 0 ? "No promo codes yet." : `${active} active ${active === 1 ? "code" : "codes"} · ${past} past.`;

/** Billing › Employers › Promo codes: create, edit and switch off the codes a company can use at checkout. */
export async function EmployerPromo() {
  const [rows, employers, session] = await Promise.all([
    loadEmployerPromos().catch((e) => (console.error("[finance/employers] promo load", e), null)),
    getDb()
      .select({ id: schema.employers.id, name: schema.employers.companyName })
      .from(schema.employers)
      .where(realEmployers())
      .orderBy(asc(schema.employers.companyName))
      .catch((e) => (console.error("[finance/employers] promo employers", e), [])),
    getSession(),
  ]);
  const mayWrite = allows(session?.permissions, ["transactions:write"]);
  const active = rows?.filter((r) => r.status === "active").length ?? 0;
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={rows ? finding(active, rows.length - active) : undefined} />
      <ViewTabs label="Employer billing" active="promo" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {rows ? (
        <EmployerPromoTable rows={rows} employers={employers} canWrite={mayWrite} today={todayIst()} />
      ) : (
        <Panel>
          <AdminLoadError what="the promo codes" retryHref={financeHref("employers", { view: "promo" })} />
        </Panel>
      )}
    </div>
  );
}
