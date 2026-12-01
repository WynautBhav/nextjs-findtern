import type { Metadata } from "next";

import { NONE, pillRow, SectionView, type WorkLink } from "@/components/admin/finance/section-view";
import { StatusBadge } from "@/components/admin/status-badge";
import type { Column } from "@/components/admin/data-table";
import { FILTERS, VIEWS } from "@/lib/admin/finance/contract";
import type { DocumentRow } from "@/lib/admin/finance/documents";
import { listFinanceDocuments } from "@/lib/admin/finance/documents-load";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { formatDate, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Invoices & billing · Finance · Admin" };
export const dynamic = "force-dynamic";

type View = (typeof VIEWS.invoices)[number];
const m = (minor: number, cur: string) => formatMoney(minor, cur, { zeroLabel: false });
const PARTY = { employer: "Employer", candidate: "Candidate", college: "College" } as Record<string, string>;

const WORK: WorkLink[] = [
  { label: "New manual invoice", href: "/admin/invoices" },
  { label: "All transactions", href: "/admin/transactions" },
];

const COLUMNS: Column<DocumentRow>[] = [
  {
    header: "Number",
    cell: (r) => (
      <a href={r.href} target="_blank" rel="noopener noreferrer" className="nums rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {r.number}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    ),
  },
  { header: "Document", cell: (r) => (FILTERS.doc as Record<string, string>)[r.kind] ?? r.kind },
  { header: "To", cell: (r) => <span className="block min-w-0"><span className="block truncate text-sm text-foreground">{r.partyName}</span><span className="block text-xs text-text-subtle">{PARTY[r.party] ?? r.party}</span></span> },
  { header: "Amount", numeric: true, cell: (r) => `${r.kind === "credit-note" ? "−" : ""}${m(r.amountMinor, r.currency)}` },
  { header: "GST", numeric: true, cell: (r) => (!r.gst ? "Not a tax document" : r.currency === "USD" ? "Export, no GST" : r.gst.igstMinor ? `IGST ${m(r.gst.igstMinor, r.currency)}` : r.gst.cgstMinor ? `CGST+SGST ${m(r.gst.cgstMinor + r.gst.sgstMinor, r.currency)}` : NONE) },
  { header: "Status", cell: (r) => <StatusBadge value={r.status} /> },
  { header: "Date", cell: (r) => formatDate(r.date) },
];

/** Invoices & billing: every document Finance issues (tax invoices, manual invoices, credit notes, advice, vouchers), one list. */
export default async function FinanceInvoicesPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view: View = (VIEWS.invoices as readonly string[]).includes(params.view) ? (params.view as View) : "all";
  const req = parsePageRequest(params);
  const fixedDoc = view === "manual" ? "manual" : view === "credit-notes" ? "credit-note" : null;
  const doc = fixedDoc ?? (params.doc && params.doc in FILTERS.doc ? params.doc : null);
  const currency = params.currency === "INR" || params.currency === "USD" ? params.currency : null;

  let all: DocumentRow[] | null = null;
  try {
    all = await listFinanceDocuments(params.q ? { q: params.q.slice(0, 100) } : {});
  } catch (e) {
    console.error("[finance/invoices] load", e);
  }
  const rows = (all ?? []).filter((r) => (!doc || r.kind === doc) && (!currency || r.currency === currency));
  // Each pill counts the rows it would show, the other filter kept.
  const docCounts = Object.fromEntries(Object.keys(FILTERS.doc).map((k) => [k, (all ?? []).filter((r) => r.kind === k && (!currency || r.currency === currency)).length]));
  const curCounts = Object.fromEntries(["INR", "USD"].map((c) => [c, (all ?? []).filter((r) => r.currency === c && (!doc || r.kind === doc)).length]));
  const sum = (cur: string) => rows.filter((r) => r.currency === cur).reduce((s, r) => s + (r.kind === "credit-note" ? -r.amountMinor : r.amountMinor), 0);
  const usd = sum("USD");

  return (
    <SectionView
      section="invoices"
      view={view}
      views={VIEWS.invoices.map((k) => ({ key: k, count: all ? (k === "all" ? all.length : all.filter((r) => r.kind === (k === "manual" ? "manual" : "credit-note")).length) : undefined }))}
      params={params}
      pills={[...(fixedDoc ? [] : [pillRow("doc", "Document", docCounts)]), pillRow("currency", "Currency", curCounts)]}
      stats={
        all
          ? [
              { label: "Documents", value: rows.length.toLocaleString("en-IN") },
              { label: "Total in ₹", value: m(sum("INR"), "INR"), sub: "Credit notes subtracted" },
              ...(usd ? [{ label: "Total in $", value: m(usd, "USD"), sub: "Credit notes subtracted" }] : []),
            ]
          : undefined
      }
      columns={COLUMNS}
      rows={rows.slice(req.offset, req.offset + req.perPage)}
      total={rows.length}
      page={req.page}
      perPage={req.perPage}
      rowKey={(r) => `${r.kind}:${r.id}`}
      noun="documents"
      work={WORK}
      failed={!all}
    />
  );
}
