"use client";

import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, ExternalLink, Search } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { buttonClass } from "@/components/ui/button";
import { StatusBadge } from "@/components/admin/status-badge";
import { FILTER_CONTROL } from "@/components/admin/filter-controls";
import { nextSorts, sortRows, type SortDir, type SortKey, type SortValue } from "@/lib/admin/finance/multi-sort";
import { BAND_NAME, type CellBand, type CellView, type DataCell, type DataColumn, type DataKind, type DataRow, type DataSet } from "@/lib/admin/finance/data-set";
import { dataCsvColumn } from "@/lib/admin/finance/data-set-csv";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The Intern billing list (owner spec, 3 Dec 2026): every table and every pop-up list sorts on several columns (click a
 * header; shift+click adds a tie-breaker) and shows or hides columns from "Columns". The set is in memory (the Intern
 * loaders already read the whole set), so sorting, hiding and paging never reload the page. Hidden columns are kept per
 * list in this browser only.
 */

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export type SmartColumn<T> = {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** What the column sorts on; leave unset for a column that does not sort (actions). */
  sortValue?: (row: T) => SortValue;
  /** Right-aligned figures; also sorts largest first on the first click. */
  numeric?: boolean;
  /** Off until the person turns it on in Columns. */
  defaultHidden?: boolean;
  /** Always shown, never in Columns (the name column, an action column). */
  fixed?: boolean;
  /** The cell as plain text for the CSV; a column without it is left out of the file. */
  csv?: (row: T) => unknown;
  className?: string;
};

export type SmartTableProps<T> = {
  columns: SmartColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  caption: string;
  /** Remembers hidden columns in this browser under this key. */
  storageKey?: string;
  initialSort?: SortKey[];
  /** Text to search; leave unset for no search box. */
  searchText?: (row: T) => string;
  searchPlaceholder?: string;
  empty?: string;
  pageSize?: number;
  /** Extra controls on the toolbar, after the search box. */
  toolbar?: React.ReactNode;
  rowClassName?: (row: T) => string | undefined;
  /** Rows for the footer (totals), under the same columns. */
  footer?: React.ReactNode;
  className?: string;
  /** Search text to start with (a link that names one candidate). */
  initialQuery?: string;
  /** Adds an Export button (CSV named after this) for exactly the rows matched and the columns shown. */
  exportName?: string;
  /** false hides the row count and Export (a page whose spec leaves them out, e.g. Invoices & billing). Default true. */
  tools?: boolean;
};

const COLS_EVENT = "ib-cols-change";

function readSaved(key: string | undefined): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(`ib-cols:${key}`);
  } catch {
    return null;
  }
}

function writeHidden(key: string | undefined, hidden: string[]) {
  if (!key) return;
  try {
    window.localStorage.setItem(`ib-cols:${key}`, JSON.stringify(hidden));
  } catch {
    // Private window or blocked storage: the choice lasts until the page closes (kept in memory below).
  }
  window.dispatchEvent(new Event(COLS_EVENT));
}

const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(COLS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(COLS_EVENT, cb);
  };
};

function parseHidden(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}

export function SmartTable<T>({ columns, rows, rowKey, caption, storageKey, initialSort = [], searchText, searchPlaceholder = "Search", empty = "Nothing here yet.", pageSize = 25, toolbar, rowClassName, footer, className, initialQuery = "", exportName, tools = true }: SmartTableProps<T>) {
  const [sorts, setSorts] = useState<SortKey[]>(initialSort);
  // Hidden columns: what this browser saved for the list, else the columns' defaults. Read through
  // useSyncExternalStore so the server render (no storage) and the first client render agree.
  const saved = useSyncExternalStore(subscribe, () => readSaved(storageKey), () => null);
  const [memory, setMemory] = useState<string[] | null>(null);
  const hidden = useMemo(() => memory ?? parseHidden(saved) ?? columns.filter((c) => c.defaultHidden).map((c) => c.key), [memory, saved, columns]);
  const [q, setQ] = useState(initialQuery);
  const [page, setPage] = useState(1);
  // "View all": every matched row on one page; the pager comes back with "10 a page".
  const [all, setAll] = useState(false);

  const visible = columns.filter((c) => c.fixed || !hidden.includes(c.key));
  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const matched = searchText && words.length ? rows.filter((r) => words.every((w) => searchText(r).toLowerCase().includes(w))) : rows;
    return sortRows(matched, sorts, (r, k) => byKey.get(k)?.sortValue?.(r));
  }, [rows, q, sorts, searchText, byKey]);

  const capped = Math.max(1, Math.ceil(shown.length / pageSize));
  const pages = all ? 1 : capped;
  const current = Math.min(page, pages);
  const slice = all ? shown : shown.slice((current - 1) * pageSize, current * pageSize);

  const toggle = (key: string, on: boolean) => {
    const next = on ? hidden.filter((k) => k !== key) : [...hidden, key];
    setMemory(next);
    writeHidden(storageKey, next);
  };
  const sortBy = (c: SmartColumn<T>, additive: boolean) => {
    setSorts((s) => nextSorts(s, c.key, { additive, firstDir: c.numeric ? "desc" : "asc" }));
    setPage(1);
  };
  const choosable = columns.filter((c) => !c.fixed);

  return (
    <div className={cn("overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel)] shadow-[var(--admin-shadow)]", className)}>
      <div className="flex flex-wrap items-center gap-2 border-b border-[color:var(--admin-rule)] px-3 py-2.5">
        {searchText ? (
          <label className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:max-w-xs">
            <span className="sr-only">{searchPlaceholder}</span>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-subtle" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className={cn(FILTER_CONTROL, "h-9 w-full pl-9")}
            />
          </label>
        ) : null}
        {toolbar}
        {tools ? (<>
        <span className="ml-auto text-xs text-text-subtle nums" aria-live="polite">
          {shown.length.toLocaleString("en-IN")} {shown.length === 1 ? "row" : "rows"}
          {sorts.length > 1 ? ` · sorted by ${sorts.length} columns` : ""}
        </span>
        {/* Every list exports (owner, 3 Dec 2026): a column without its own CSV value exports the value it sorts by. */}
        <DialogExport name={exportName ?? caption} rows={shown} columns={visible.flatMap((c) => { const v = c.csv ?? c.sortValue; return v && typeof c.header === "string" && c.header ? [{ header: c.header, value: v }] : []; })} />
        </>) : null}
        {choosable.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(buttonClass({ variant: "outline", size: "sm" }), "gap-1.5")}>
              <Columns3 aria-hidden className="size-4" />
              Columns
              {hidden.length ? <span className="nums text-text-subtle">({visible.length}/{columns.length})</span> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
              <DropdownMenuLabel>Show columns</DropdownMenuLabel>
              {choosable.map((c) => (
                <DropdownMenuCheckboxItem key={c.key} checked={!hidden.includes(c.key)} onCheckedChange={(v) => toggle(c.key, Boolean(v))} onSelect={(e) => e.preventDefault()}>
                  {c.header}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}. Click a column header to sort; shift and click to sort by a second column.</caption>
          <thead>
            <tr className="border-b border-[color:var(--admin-rule)] text-left">
              {visible.map((c) => {
                const at = sorts.findIndex((s) => s.key === c.key);
                const dir: SortDir | null = at >= 0 ? sorts[at].dir : null;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={at === 0 ? (dir === "asc" ? "ascending" : "descending") : undefined}
                    className={cn("h-10 px-3 text-[13px] font-normal whitespace-nowrap text-text-subtle", c.numeric && "text-right", c.className)}
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        onClick={(e) => sortBy(c, e.shiftKey)}
                        className={cn("-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 transition-colors hover:text-foreground", at >= 0 && "text-foreground", c.numeric && "flex-row-reverse", FOCUS)}
                      >
                        {c.header}
                        {dir === "asc" ? <ArrowUp aria-hidden className="size-3.5" /> : dir === "desc" ? <ArrowDown aria-hidden className="size-3.5" /> : <ArrowUpDown aria-hidden className="size-3.5 opacity-40" />}
                        {at >= 0 && sorts.length > 1 ? <span className="nums text-[11px] text-text-subtle">{at + 1}</span> : null}
                        <span className="sr-only">{at >= 0 ? `, sorted ${dir === "asc" ? "ascending" : "descending"}` : ", sort"}</span>
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slice.length ? (
              slice.map((r) => (
                <tr key={rowKey(r)} className={cn("border-b border-[color:var(--admin-rule)] transition-colors last:border-0 hover:bg-[color:var(--admin-panel-2)]", rowClassName?.(r))}>
                  {visible.map((c) => (
                    <td key={c.key} className={cn("px-3 py-2.5 align-middle", c.numeric && "text-right nums tabular-nums whitespace-nowrap", c.className)}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={visible.length} className="px-3 py-10 text-center text-sm text-text-subtle">
                  {q ? "No rows match that search." : empty}
                </td>
              </tr>
            )}
          </tbody>
          {footer && slice.length ? <tfoot className="border-t border-[color:var(--admin-rule)] font-semibold">{footer}</tfoot> : null}
        </table>
      </div>
      {capped > 1 ? (
        <nav aria-label={`${caption} pages`} className="flex flex-wrap items-center justify-end gap-2 border-t border-[color:var(--admin-rule)] px-3 py-2 text-sm">
          <button type="button" onClick={() => { setAll(!all); setPage(1); }} className={cn(buttonClass({ variant: "light", size: "sm" }), "mr-auto")}>
            {all ? `${pageSize} a page` : `View all ${shown.length.toLocaleString("en-IN")}`}
          </button>
          {all ? null : (
            <>
          <span className="text-text-subtle nums">
            Page {current} of {pages}
          </span>
          <button type="button" disabled={current <= 1} onClick={() => setPage(current - 1)} className={buttonClass({ variant: "outline", size: "sm" })}>
            Previous
          </button>
          <button type="button" disabled={current >= pages} onClick={() => setPage(current + 1)} className={buttonClass({ variant: "outline", size: "sm" })}>
            Next
          </button>
            </>
          )}
        </nav>
      ) : null}
    </div>
  );
}

/* ── data-driven columns: a server page or an API hands plain JSON, the client renders it ─────────────────────────── */

export type { CellBadge, CellBand, CellView, DataCell, DataColumn, DataKind, DataRow, DataSet } from "@/lib/admin/finance/data-set";
export { BAND_NAME };
const BAND_RANGE = { standard: "0–6", skilled: "6–8", assured: "8+" } as const;
const BAND_DOT = { standard: "bg-[#6b4a33]", skilled: "bg-[#b9895b]", assured: "bg-[#e7d3b5] ring-1 ring-[#b9895b]/50" } as const;

export function BandTag({ band, score }: CellBand) {
  if (!band) return <span className="text-text-subtle">No score yet</span>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className={cn("size-2 rounded-full", BAND_DOT[band])} />
      {BAND_NAME[band]}
      <span className="text-xs text-text-subtle nums">{score !== null ? score.toFixed(1) : BAND_RANGE[band]}</span>
    </span>
  );
}

const isObj = (v: DataCell): v is Exclude<DataCell, string | number | null> => typeof v === "object" && v !== null;
const NONE = <span className="text-text-subtle">—</span>;

/** A PDF or page opened over the list, never a new page (owner spec: zero redirects). */
/** `children` replaces the label as the button's face (the Stipend tab's whole Offer entry opens the offer). */
export function ViewDocButton({ view, className, children }: { view: CellView; className?: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // Opened from state, so focus is handed back to this button when the window closes (Escape inside the PDF included).
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    window.setTimeout(() => btn.current?.focus(), 0);
  };
  // An admin page opens as the page alone (AdminShell's embed mode); "Open in a new tab" keeps the full console.
  const frameSrc = view.href.startsWith("/admin/") ? `${view.href}${view.href.includes("?") ? "&" : "?"}embed=1` : view.href;
  return (
    <>
      <button ref={btn} type="button" onClick={() => setOpen(true)} className={cn("rounded-sm text-sm font-medium text-foreground underline-offset-4 hover:underline", FOCUS, className)}>
        {children ?? view.label}
      </button>
      {open ? (
        <Dialog open onOpenChange={(o) => (o ? setOpen(true) : close())}>
          <DialogContent className="flex h-[min(88dvh,60rem)] flex-col gap-3 p-4 sm:max-w-4xl">
            <DialogHeader className="pr-10">
              <DialogTitle className="text-base">{view.title}</DialogTitle>
              <DialogDescription className="flex items-center gap-1">
                <a href={view.href} target="_blank" rel="noopener" className={cn("inline-flex items-center gap-1 rounded-sm underline-offset-4 hover:underline", FOCUS)}>
                  Open in a new tab <ExternalLink aria-hidden className="size-3.5" />
                </a>
              </DialogDescription>
            </DialogHeader>
            <iframe
              src={frameSrc}
              title={view.title}
              className="min-h-0 w-full flex-1 rounded-md border border-[color:var(--admin-rule)] bg-white"
              // Keys pressed inside the document never reach the dialog, so Escape there closed nothing (browser pass, 4 Dec).
              // Same-origin document: listen inside it; a cross-origin one throws and keeps the Close button only.
              onLoad={(e) => {
                try {
                  e.currentTarget.contentWindow?.addEventListener("keydown", (k) => (k.key === "Escape" ? close() : undefined));
                } catch {}
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function renderCell(kind: DataKind, v: DataCell): React.ReactNode {
  if (v === null || v === undefined || v === "") return NONE;
  switch (kind) {
    case "money":
      return typeof v === "number" ? formatMoney(v, "INR", { zeroLabel: false }) : NONE;
    case "usd":
      return typeof v === "number" ? formatMoney(v, "USD", { zeroLabel: false }) : NONE;
    case "number":
      return typeof v === "number" ? v.toLocaleString("en-IN") : String(v);
    case "pct":
      return typeof v === "number" ? `${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%` : String(v);
    case "date":
      return typeof v === "string" ? <span className="nums whitespace-nowrap">{formatDate(v)}</span> : NONE;
    case "badge":
      return isObj(v) && "tone" in v ? <StatusBadge tone={v.tone} label={v.label} /> : String(v);
    case "view":
      return isObj(v) && "href" in v ? <ViewDocButton view={v} /> : NONE;
    case "band":
      return isObj(v) && "band" in v ? <BandTag band={v.band} score={v.score} /> : NONE;
    default:
      return isObj(v) ? ("label" in v ? v.label : NONE) : String(v);
  }
}

function sortOf(kind: DataKind, v: DataCell): SortValue {
  if (v === null || v === undefined) return null;
  if (isObj(v)) return "band" in v ? (v.score ?? (v.band ? { standard: 1, skilled: 2, assured: 3 }[v.band] * 3 : null)) : v.label;
  if (kind === "date" && typeof v === "string") return v;
  return v;
}

export function dataColumns(cols: DataColumn[]): SmartColumn<DataRow>[] {
  return cols.map((c) => {
    const kind = c.kind ?? "text";
    const numeric = kind === "money" || kind === "usd" || kind === "number" || kind === "pct";
    return {
      key: c.key,
      header: c.header,
      numeric,
      defaultHidden: c.defaultHidden,
      fixed: c.fixed,
      // A row that carries its person's profile (`profile`) makes the name open it.
      cell: (r) =>
        c.key === "name" && typeof r.profile === "string" && r[c.key] ? (
          <Link href={r.profile} className="font-medium underline-offset-2 hover:underline focus-visible:underline">{String(r[c.key])}</Link>
        ) : (
          renderCell(kind, r[c.key] ?? null)
        ),
      csv: dataCsvColumn(c)?.value,
      sortValue: kind === "view" ? undefined : (r) => sortOf(kind, r[c.key] ?? null),
    };
  });
}

const textOf = (r: DataRow) =>
  Object.entries(r)
    .filter(([k]) => k !== "profile")
    .map(([, v]) => v)
    .map((v) => (isObj(v) ? ("label" in v ? v.label : "band" in v && v.band ? BAND_NAME[v.band] : "") : String(v ?? "")))
    .join(" ");

/** A JSON data set as a sortable list with column toggles. */
export function DataSetTable({ set, storageKey, pageSize, exportName }: { set: Pick<DataSet, "columns" | "rows" | "title" | "initialSort">; storageKey?: string; pageSize?: number; exportName?: string }) {
  const columns = useMemo(() => dataColumns(set.columns), [set.columns]);
  return <SmartTable columns={columns} rows={set.rows} rowKey={(r) => r.id} caption={set.title} storageKey={storageKey} initialSort={set.initialSort} searchText={set.rows.length > 8 ? textOf : undefined} searchPlaceholder="Search this list" pageSize={pageSize ?? 15} exportName={exportName} />;
}

/** The floating pop-up every KPI, count and row action opens (owner spec: never a redirect). */
export function DataModal({ open, onOpenChange, set, loading, error, storageKey }: { open: boolean; onOpenChange: (o: boolean) => void; set: DataSet | null; loading?: boolean; error?: string | null; storageKey?: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-4 sm:max-w-5xl sm:p-6">
        <DialogHeader className="pr-10">
          <DialogTitle className="text-base">{set?.title ?? "Loading"}</DialogTitle>
          {set?.description ? <DialogDescription>{set.description}</DialogDescription> : <DialogDescription className="sr-only">Breakdown</DialogDescription>}
        </DialogHeader>
        {error ? (
          <p role="alert" className="rounded-md border border-[color:var(--admin-rule)] p-4 text-sm">
            {error}
          </p>
        ) : loading || !set ? (
          <div aria-busy="true" className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-9 animate-pulse rounded-md bg-[color:var(--admin-panel-2)] motion-reduce:animate-none" />
            ))}
          </div>
        ) : (
          <>
            <DataSetTable set={set} storageKey={storageKey} exportName={set.title} />
            {set.note ? <p className="text-xs text-text-subtle">{set.note}</p> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * A count, card or link that opens its breakdown in a pop-up, fetched when opened (a sign-up list can be thousands of
 * rows; the page never carries it). `href` is an admin JSON route returning a DataSet.
 */
export function BreakdownTrigger({ href, children, className, label, storageKey }: { href: string; children: React.ReactNode; className?: string; label: string; storageKey?: string }) {
  const [open, setOpen] = useState(false);
  // Cached per href: the same trigger on another scope (`?scope=` is a same-page navigation) must load its own list.
  const [cache, setCache] = useState<{ href: string; set: DataSet } | null>(null);
  const set = cache?.href === href ? cache.set : null;
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setOpen(true);
    if (set) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(href, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error(res.status === 403 ? "You do not have access to this list." : "This list could not load. Try again.");
      setCache({ href, set: (await res.json()) as DataSet });
    } catch (e) {
      setError(e instanceof Error ? e.message : "This list could not load. Try again.");
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <button type="button" onClick={load} aria-haspopup="dialog" aria-label={label} className={className}>
        {children}
      </button>
      {open ? <DataModal open onOpenChange={(o) => (o ? setOpen(true) : (setOpen(false), error && setCache(null)))} set={set} loading={loading} error={error} storageKey={storageKey} /> : null}
    </>
  );
}
