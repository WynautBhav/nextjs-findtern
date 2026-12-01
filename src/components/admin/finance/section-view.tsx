import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { DataTable, type Column } from "@/components/admin/data-table";
import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { FILTERS, VIEW_LABEL, financeHref, type FilterKey, type FinanceSection } from "@/lib/admin/finance/contract";
import { cn } from "@/lib/utils";

export type PillRow = { key: string; label: string; options: { value: string; label: string; count?: number }[] };
export type WorkLink = { label: string; href: string };

const PILL =
  "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A filter row from a facet map: the URL values, labelled from the contract (or `labels`), each with its own count. */
export function pillRow(key: FilterKey | "status", label: string, counts: Record<string, number> | undefined, labels?: Record<string, string>): PillRow {
  const names: Record<string, string> = labels ?? (FILTERS[key as FilterKey] as Record<string, string>);
  // "all" is the facet total, drawn as the All pill.
  const values = (counts ? Object.keys(counts) : Object.keys(names)).filter((v) => v !== "all");
  return { key, label, options: values.map((v) => ({ value: v, label: names[v] ?? v, count: counts?.[v] })) };
}

/**
 * One Finance section screen: header (breadcrumbs, title, section tabs), the section's views, one row of filter pills,
 * a line that says what the list adds up to, the table, and the pages where the work on these rows is done.
 * Every pill and tab is a link, so a filtered list has its own URL (the overview links straight into it).
 */
export function SectionView<T>({
  section,
  view,
  views,
  params,
  pills,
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
}: {
  section: Exclude<FinanceSection, "overview">;
  view: string;
  views: { key: string; count?: number }[];
  params: Record<string, string>;
  pills: PillRow[];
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

      <nav aria-label={`${VIEW_LABEL[view] ?? view} views`} className="flex flex-wrap gap-2">
        {views.map((v) => {
          const on = v.key === view;
          return (
            <Link
              key={v.key}
              href={financeHref(section, { view: v.key })}
              aria-current={on ? "page" : undefined}
              className={cn(PILL, "border", on ? "border-foreground bg-foreground text-background" : "border-[color:var(--admin-rule)] bg-[color:var(--admin-panel)] text-foreground hover:bg-[color:var(--admin-panel-2)]")}
            >
              {VIEW_LABEL[v.key] ?? v.key}
              {v.count !== undefined ? <span className={cn("nums tabular-nums", on ? "opacity-80" : "text-text-subtle")}>{v.count}</span> : null}
            </Link>
          );
        })}
      </nav>

      {pills.length ? (
        <div className="space-y-2">
          {pills.map((p) => (
            <div key={p.key} className="flex flex-wrap items-center gap-1.5" role="group" aria-label={p.label}>
              <span className="me-1 w-20 shrink-0 text-xs text-text-subtle">{p.label}</span>
              <Link href={hrefWith(p.key, null)} aria-current={!params[p.key] ? "true" : undefined} className={cn(PILL, "min-h-8 px-2.5", !params[p.key] ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "text-text-subtle hover:bg-[color:var(--admin-panel-2)] hover:text-foreground")}>
                All
              </Link>
              {p.options.map((o) => {
                const on = params[p.key] === o.value;
                return (
                  <Link
                    key={o.value}
                    href={hrefWith(p.key, on ? null : o.value)}
                    aria-current={on ? "true" : undefined}
                    className={cn(PILL, "min-h-8 px-2.5", on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "text-foreground hover:bg-[color:var(--admin-panel-2)]")}
                  >
                    {o.label}
                    {o.count !== undefined ? <span className={cn("nums tabular-nums", on ? "opacity-80" : "text-text-subtle")}>{o.count}</span> : null}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}

      {failed ? (
        <AdminLoadError what={`the ${noun}`} retryHref={financeHref(section, { view })} />
      ) : (
        <Panel>
          {finding || work?.length ? (
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-[var(--admin-pad-panel)] pt-[var(--admin-pad-panel)]">
              {finding ? <p className="text-sm text-foreground">{finding}</p> : <span />}
              {work?.length ? (
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {work.map((w) => (
                    <Link key={w.href} href={w.href} className="inline-flex items-center gap-1 rounded-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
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
