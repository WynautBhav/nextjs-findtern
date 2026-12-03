import type { Metadata } from "next";

import { DateRangeForm } from "@/components/admin/date-range-form";
import { CreatePromoButton } from "@/components/admin/finance/intern-promo-actions";
import { PromoTable } from "@/components/admin/finance/intern-promo-table";
import { ViewTabs } from "@/components/admin/finance/intern-promo-views";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { StatStrip, type Stat } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { ADMIN_SURFACE } from "@/components/admin/surface";
import { TableToolbar } from "@/components/admin/table-toolbar";
import { canWrite } from "@/lib/admin/permissions";
import { internTabPath } from "@/lib/admin/finance/contract";
import {
  DISCOUNT_LABEL, PROMO_STATUS_LABEL, PROMO_STATUSES, PROMO_TYPE_LABEL, PROMO_TYPES, parsePromoFilters, promoStrip, promoView,
  type DiscountKind,
} from "@/lib/admin/finance/intern-promo";
import { loadCollegeChoices, loadInternPromos } from "@/lib/admin/finance/intern-promo-load";
import { flattenParams, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Promo codes · Intern billing · Finance · Admin" };
export const dynamic = "force-dynamic";

const n = (x: number) => x.toLocaleString("en-IN");
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const finding = (all: ReturnType<typeof promoStrip>) =>
  all.codes === 0
    ? "No promo codes yet"
    : `${n(all.active)} active ${all.active === 1 ? "code" : "codes"}${all.seatsIssued > 0 ? ` · ${n(all.seatsFilled)} of ${n(all.seatsIssued)} seats filled` : ""}`;

/** Billing & payments › Intern › Promo codes: the intern codes (appliesTo intern or both), live ones first, past ones one click away. */
export default async function InternPromoPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const f = parsePromoFilters(params);
  const session = await getSession();
  const mayWrite = canWrite(session?.permissions, "/api/admin/promo-codes");
  const canMintWaiver = session?.role === "admin" && canWrite(session.permissions, "/api/admin/promo-codes/full-waiver");

  let data: Awaited<ReturnType<typeof loadInternPromos>> | null = null;
  try {
    data = await loadInternPromos();
  } catch (e) {
    console.error("[finance/intern/promo] load", e);
  }
  const colleges = mayWrite ? await loadCollegeChoices().catch((e) => (console.error("[finance/intern/promo] colleges", e), [])) : [];
  const header = (subtitle?: string, withAction = false) => (
    <InternHeader tab="promo" subtitle={subtitle} action={withAction && mayWrite ? <CreatePromoButton canMintWaiver={canMintWaiver} colleges={colleges} /> : undefined} />
  );
  if (!data) {
    return (
      <div className="container-page section-y space-y-[var(--admin-gap)]">
        {header()}
        <Panel>
          <AdminLoadError what="the promo codes" retryHref={internTabPath("promo")} />
        </Panel>
      </div>
    );
  }

  const view = promoView(data.rows, f);
  const s = promoStrip(view.filtered);
  const shown = new Set(view.rows.map((r) => r.id));
  const stats: Stat[] = [
    { label: "Active codes", value: n(s.active), sub: `of ${n(s.codes)} ${s.codes === 1 ? "code" : "codes"}` },
    {
      label: "Seats filled",
      value: s.seatsIssued > 0 ? `${n(s.seatsFilled)} of ${n(s.seatsIssued)}` : n(s.seatsFilled),
      sub: s.unlimitedCodes > 0 ? `${n(s.unlimitedCodes)} ${s.unlimitedCodes === 1 ? "code has" : "codes have"} no limit` : undefined,
    },
    { label: "Discount given", value: inr(s.discountGivenMinor) },
    { label: "Students who used a code", value: n(s.students) },
  ];
  const tab = (key: "active" | "past", label: string) => ({ key, label, count: view.counts[key], href: `${internTabPath("promo")}${toQueryString({ ...params, view: key === "past" ? "past" : "", page: "" })}`, active: f.view === key });
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      {header(finding(promoStrip(data.rows)), true)}
      <ViewTabs label="Promo code views" items={[tab("active", "Active promo codes"), tab("past", "Past promo codes")]} />
      <StatStrip stats={stats} />
      <div className="space-y-3">
        <div className={`${ADMIN_SURFACE} p-[var(--admin-pad-panel)]`}>
          <TableToolbar
            searchPlaceholder="Search name, discount, status, seats"
            extraBefore={<DateRangeForm params={params} fromLabel="Live from" toLabel="Live to" />}
            filters={[
              { key: "status", label: "Status", allLabel: "All statuses", options: PROMO_STATUSES.map((v) => ({ value: v, label: PROMO_STATUS_LABEL[v] })) },
              { key: "type", label: "Type", allLabel: "All types", options: PROMO_TYPES.map((v) => ({ value: v, label: PROMO_TYPE_LABEL[v] })) },
              { key: "discount", label: "Discount", allLabel: "All discounts", options: (Object.keys(DISCOUNT_LABEL) as DiscountKind[]).map((v) => ({ value: v, label: DISCOUNT_LABEL[v] })) },
            ]}
            exportHref={`/api/admin/finance/intern/promo/export${toQueryString({ ...params, page: "" })}`}
          />
        </div>
        <PromoTable
          rows={view.rows}
          promos={data.promos.filter((p) => shown.has(p.id))}
          mayWrite={mayWrite}
          canMintWaiver={canMintWaiver}
          caption={f.view === "past" ? "Past promo codes" : "Active promo codes"}
          empty={f.view === "past" ? "No past promo codes. A code lands here when it ends, fills up or is switched off." : "No active promo codes. Create a promo to give students a discount at checkout."}
        />
      </div>
    </div>
  );
}
