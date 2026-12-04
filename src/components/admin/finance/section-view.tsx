import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { DataTable, type Column } from "@/components/admin/data-table";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { FILTERS, VIEW_LABEL, financeHref, type FilterKey, type FinanceSection } from "@/lib/admin/finance/contract";
import { cn } from "@/lib/utils";

export type PillRow = { key: string; label: string; options: { value: string; label: string; count?: number }[] };
export type WorkLink = { label: string; href: string };
/** One figure in a section's summary strip: what the filtered list adds up to. `attention` marks money still waiting. */
export type Stat = { label: string; value: React.ReactNode; sub?: React.ReactNode; attention?: boolean };

/** A missing value in a table cell: a grey dash, read as "None". A real zero is printed as a figure. */
export const NONE = (
  <span className="text-text-subtle">
    <span aria-hidden>—</span>
    <span className="sr-only">None</span>
  </span>
);

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SEG = cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm transition-colors", FOCUS);
const CHIP = cn("inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] transition-colors", FOCUS);

/** A filter row from a facet map: the URL values, labelled from the contract (or `labels`), each with its own count. */
export function pillRow(key: FilterKey | "status", label: string, counts: Record<string, number> | undefined, labels?: Record<string, string>): PillRow {
  const names: Record<string, string> = labels ?? (FILTERS[key as FilterKey] as Record<string, string>);
  // "all" is the facet total, drawn as the All pill.
  const values = (counts ? Object.keys(counts) : Object.keys(names)).filter((v) => v !== "all");
  return { key, label, options: values.map((v) => ({ value: v, label: names[v] ?? v, count: counts?.[v] })) };
}

/** The summary strip: one container split by hairlines into equal cells, label above figure. */
export function StatStrip({ stats }: { stats: Stat[] }) {
  return (
    <dl className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-rule)] shadow-[var(--admin-shadow)]", stats.length >= 3 ? "lg:grid-cols-4" : "sm:grid-cols-2", stats.length === 3 && "lg:grid-cols-3")}>
      {stats.map((s, i) => (
        <div key={i} className={cn("min-w-0 bg-[color:var(--admin-panel)] px-[var(--admin-pad-panel)] py-4", stats.length % 2 === 1 && i === stats.length - 1 && "col-span-2 lg:col-span-1")}>
          <dt className="flex items-center gap-1.5 text-sm text-text-subtle">
            {s.attention ? <span aria-hidden className="size-1.5 rounded-full bg-warning" /> : null}
            {s.label}
          </dt>
          <dd className="nums mt-1 text-xl font-semibold tabular-nums tracking-[-0.01em] text-foreground sm:text-2xl">{s.value}</dd>
          {s.sub ? <dd className="nums mt-0.5 truncate text-xs tabular-nums text-text-subtle">{s.sub}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

export type ViewTab = { key: string; label: string; href: string; count?: number };

/** A section's views (and pages) as a segmented track that scrolls sideways on a phone rather than wrapping into a second row. */
export function ViewTabs({ label, active, items }: { label: string; active: string; items: ViewTab[] }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <nav aria-label={label} className="inline-flex gap-1 rounded-full bg-[color:var(--admin-panel-2)] p-1">
        {items.map((v) => {
          const on = v.key === active;
          return (
            <Link
              key={v.key}
              href={v.href}
              aria-current={on ? "page" : undefined}
              className={cn(SEG, on ? "bg-[color:var(--admin-panel)] font-medium text-foreground shadow-[0_1px_2px_rgb(15_30_25/0.08),0_2px_8px_-2px_rgb(15_30_25/0.12)]" : "text-text-subtle hover:text-foreground")}
            >
              {v.label}
              {v.count !== undefined ? (
                <span className={cn("nums rounded-full px-1.5 text-xs tabular-nums", on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "bg-[color:var(--admin-panel)] text-text-subtle")}>{v.count}</span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * One Finance section screen: header (breadcrumbs, title, section tabs), the section's views as a segmented control,
 * what the list adds up to (the summary strip), one compact row of filters, the table, and the pages where the work on
 * these rows is done. Every view and filter is a link, so a filtered list has its own URL (the overview links into it).
 */
export function SectionView<T>({
  section,
  view,
  views,
  params,
  pills,
  stats,
  finding,
  columns,
  rows,
  total,
  page,
  perPage,
  rowKey,
  noun,
  work,
  failed,
  empty,
  lead,
}: {
  section: Exclude<FinanceSection, "overview">;
  view: string;
  views: { key: string; count?: number }[];
  params: Record<string, string>;
  pills: PillRow[];
  stats?: Stat[];
  finding?: React.ReactNode;
  columns: Column<T>[];
  rows: T[];
  total: number;
  page: number;
  perPage: number;
  rowKey: (r: T) => string;
  noun: string;
  work?: WorkLink[];
  failed?: boolean;
  empty?: { title: string; body: string };
  /** Tabs before the views (Employers: the Dashboard), each its own page. */
  lead?: ViewTab[];
}) {
  const filters = Object.fromEntries(pills.map((p) => [p.key, params[p.key]]).filter(([, v]) => v)) as Record<string, string>;
  const base = { view, ...filters, ...(params.q ? { q: params.q } : {}) };
  const hrefWith = (key: string, value: string | null) => {
    const next: Record<string, string> = { ...base };
    if (value) next[key] = value;
    else delete next[key];
    return financeHref(section, next);
  };
  const pages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section={section} view={view} filters={filters} />

      <ViewTabs
        label={`${VIEW_LABEL[view] ?? view} views`}
        active={view}
        items={[...(lead ?? []), ...views.map((v) => ({ key: v.key, label: VIEW_LABEL[v.key] ?? v.key, href: financeHref(section, { view: v.key }), count: v.count }))]}
      />

      {!failed && stats?.length ? <StatStrip stats={stats} /> : null}

      {pills.length ? (
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          {pills.map((p) => (
            <div key={p.key} role="group" aria-label={p.label} className="flex min-w-0 max-w-full items-center gap-2">
              <span className="shrink-0 text-xs text-text-subtle">{p.label}</span>
              <div className="flex min-w-0 gap-1 overflow-x-auto">
                <Link
                  href={hrefWith(p.key, null)}
                  aria-current={!params[p.key] ? "true" : undefined}
                  className={cn(CHIP, !params[p.key] ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "bg-[color:var(--admin-panel)] text-text-subtle hover:text-foreground")}
                >
                  All
                </Link>
                {p.options.map((o) => {
                  const on = params[p.key] === o.value;
                  const zero = o.count === 0;
                  return (
                    <Link
                      key={o.value}
                      href={hrefWith(p.key, on ? null : o.value)}
                      aria-current={on ? "true" : undefined}
                      className={cn(CHIP, on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : cn("bg-[color:var(--admin-panel)] hover:bg-[color:var(--admin-bar-tint)]", zero ? "text-text-subtle" : "text-foreground"))}
                    >
                      {o.label}
                      {o.count !== undefined ? <span className={cn("nums tabular-nums", on ? "opacity-80" : "text-text-subtle")}>{o.count}</span> : null}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {failed ? (
        <AdminLoadError what={`the ${noun}`} retryHref={financeHref(section, { view })} />
      ) : (
        <Panel>
          {(finding && !stats?.length) || work?.length ? (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-[var(--admin-pad-panel)] pt-[var(--admin-pad-panel)]">
              {finding && !stats?.length ? <p className="text-sm text-foreground">{finding}</p> : <h2 className="text-base font-semibold text-foreground">{VIEW_LABEL[view] ?? view}</h2>}
              {work?.length ? (
                <p className="flex flex-wrap gap-2">
                  {work.map((w) => (
                    <Link key={w.href} href={w.href} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[color:var(--admin-rule)] px-3.5 text-sm text-foreground transition-colors hover:border-[color:var(--admin-tile)] hover:bg-[color:var(--admin-panel-2)]", FOCUS)}>
                      {w.label}
                      <ArrowUpRight className="size-3.5" aria-hidden />
                    </Link>
                  ))}
                </p>
              ) : null}
            </div>
          ) : null}
          <DataTable
            basePath={financeHref(section)}
            params={params}
            page={Math.min(page, pages)}
            pages={pages}
            total={total}
            perPage={perPage}
            rows={rows}
            rowKey={rowKey}
            noun={noun}
            caption={VIEW_LABEL[view] ?? view}
            searchPlaceholder="Search name, company, reference"
            columns={columns}
            empty={empty ?? { title: `No ${noun} here`, body: "Nothing matches these filters. Pick All to see every row." }}
          />
        </Panel>
      )}
    </div>
  );
}
