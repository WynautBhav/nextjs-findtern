import type { Metadata } from "next";

import type { Column } from "@/components/admin/data-table";
import { DataTable } from "@/components/admin/data-table";
import { DateRangeForm } from "@/components/admin/date-range-form";
import { CreatePromoButton, PromoRowActions } from "@/components/admin/finance/intern-promo-actions";
import { ViewTabs } from "@/components/admin/finance/intern-promo-views";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { NONE, StatStrip, type Stat } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { StatusBadge } from "@/components/admin/status-badge";
import type { PromoCode } from "@/lib/db/schema";
import { canWrite } from "@/lib/admin/permissions";
import { internTabPath } from "@/lib/admin/finance/contract";
import {
  DISCOUNT_LABEL, PROMO_COLUMNS, PROMO_STATUS_LABEL, PROMO_STATUSES, PROMO_TYPE_LABEL, PROMO_TYPES, parsePromoFilters, promoStrip, promoView, seatShare,
  type DiscountKind, type InternPromoRow, type PromoColumnKey,
} from "@/lib/admin/finance/intern-promo";
import { loadInternPromos } from "@/lib/admin/finance/intern-promo-load";
import { flattenParams, parsePageRequest, toQueryString, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Promo codes · Intern billing · Finance · Admin" };
export const dynamic = "force-dynamic";

const n = (x: number) => x.toLocaleString("en-IN");
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const date = (iso: string | null) => (iso ? formatDate(iso) : NONE);
const TONE = { active: "success", inactive: "neutral", expired: "neutral", full: "neutral" } as const;

/** What each column draws; the headers and which columns are figures come from PROMO_COLUMNS, the list the CSV reads too. */
const CELLS: Record<PromoColumnKey, (r: InternPromoRow) => React.ReactNode> = {
  promo: (r) => (
    <span className="block min-w-0">
      <span className="block truncate text-sm font-medium text-foreground">{r.code}</span>
      {r.description ? <span className="block truncate text-xs text-text-subtle">{r.description}</span> : null}
    </span>
  ),
  type: (r) => PROMO_TYPE_LABEL[r.type],
  status: (r) => <StatusBadge tone={TONE[r.status]} label={PROMO_STATUS_LABEL[r.status]} />,
  seatsIssued: (r) => (r.seatsIssued === null ? <span className="text-text-subtle">No limit</span> : n(r.seatsIssued)),
  seatsFilled: (r) => {
    const share = seatShare(r);
    return (
      <span className="inline-flex flex-col items-end gap-1">
        <span>{n(r.seatsFilled)}{r.seatsIssued !== null ? <span className="sr-only"> of {n(r.seatsIssued)}</span> : null}</span>
        {share !== null ? (
          <span aria-hidden className="block h-0.5 w-16 rounded-full bg-[color:var(--admin-rule)]">
            <span className="block h-full rounded-full bg-foreground" style={{ width: `${share * 100}%` }} />
          </span>
        ) : null}
      </span>
    );
  },
  discount: (r) => r.discountLabel,
  issued: (r) => date(r.issuedAt),
  expiry: (r) => date(r.expiresAt),
};

const finding = (all: ReturnType<typeof promoStrip>) =>
  all.codes === 0
    ? "No promo codes yet"
    : `${n(all.active)} active ${all.active === 1 ? "code" : "codes"}${all.seatsIssued > 0 ? ` · ${n(all.seatsFilled)} of ${n(all.seatsIssued)} seats filled` : ""}`;

/** Billing & payments › Intern › Promo codes: the intern codes (appliesTo intern or both), live ones first, past ones one click away. */
export default async function InternPromoPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const f = parsePromoFilters(params);
  const req = parsePageRequest(params);
  const session = await getSession();
  const mayWrite = canWrite(session?.permissions, "/api/admin/promo-codes");
  const canMintWaiver = session?.role === "admin" && canWrite(session.permissions, "/api/admin/promo-codes/full-waiver");

  let data: Awaited<ReturnType<typeof loadInternPromos>> | null = null;
  try {
    data = await loadInternPromos();
  } catch (e) {
    console.error("[finance/intern/promo] load", e);
  }
  const header = (subtitle?: string, withAction = false) => (
    <InternHeader tab="promo" subtitle={subtitle} action={withAction && mayWrite ? <CreatePromoButton canMintWaiver={canMintWaiver} /> : undefined} />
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
  const pages = Math.max(1, Math.ceil(view.rows.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = view.rows.slice((page - 1) * req.perPage, page * req.perPage);
  const byId = new Map<string, PromoCode>(data.promos.map((p) => [p.id, p]));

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
  const columns: Column<InternPromoRow>[] = [
    ...PROMO_COLUMNS.map((c) => ({ header: c.header, numeric: c.numeric, cell: CELLS[c.key] })),
    ...(mayWrite
      ? [{ header: <span className="sr-only">Actions</span>, label: "Actions", pin: "end" as const, className: "text-right", cell: (r: InternPromoRow) => (byId.get(r.id) ? <PromoRowActions promo={byId.get(r.id)!} canMintWaiver={canMintWaiver} /> : null) }]
      : []),
  ];

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      {header(finding(promoStrip(data.rows)), true)}
      <ViewTabs label="Promo code views" items={[tab("active", "Active promo codes"), tab("past", "Past promo codes")]} />
      <StatStrip stats={stats} />
      <DataTable
        basePath={internTabPath("promo")}
        params={params}
        page={page}
        pages={pages}
        total={view.rows.length}
        perPage={req.perPage}
        rows={shown}
        rowKey={(r) => r.id}
        columns={columns}
        noun="promo codes"
        caption={f.view === "past" ? "Past promo codes" : "Active promo codes"}
        searchPlaceholder="Search name, discount, status, seats"
        extraBefore={<DateRangeForm params={params} fromLabel="Live from" toLabel="Live to" />}
        filters={[
          { key: "status", label: "Status", allLabel: "All statuses", options: PROMO_STATUSES.map((v) => ({ value: v, label: PROMO_STATUS_LABEL[v] })) },
          { key: "type", label: "Type", allLabel: "All types", options: PROMO_TYPES.map((v) => ({ value: v, label: PROMO_TYPE_LABEL[v] })) },
          { key: "discount", label: "Discount", allLabel: "All discounts", options: (Object.keys(DISCOUNT_LABEL) as DiscountKind[]).map((v) => ({ value: v, label: DISCOUNT_LABEL[v] })) },
        ]}
        exportHref={`/api/admin/finance/intern/promo/export${toQueryString({ ...params, page: "" })}`}
        empty={
          f.view === "past"
            ? { title: "No past promo codes", body: "A code lands here when it ends, fills up or is switched off." }
            : { title: "No active promo codes", body: "Create a promo to give students a discount at checkout." }
        }
      />
    </div>
  );
}
