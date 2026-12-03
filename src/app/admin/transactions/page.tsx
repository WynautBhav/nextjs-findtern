import Link from "next/link";

import { formatDate, formatIstClock, formatMoney, formatNumber } from "@/lib/format";
import { flattenParams, parsePageRequest, toPage, type RawSearchParams } from "@/lib/admin/params";
import { AdminLoadError, AdminPageHeader, Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { ButtonLink } from "@/components/ui/button";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { StatCard, StatGrid } from "@/components/admin/stat-card";
import { DataTable } from "@/components/admin/data-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { displayStatus, gatewayLabel } from "@/lib/admin/invoice-rows";
import { viewInvoice } from "@/lib/admin/view-invoice";
import { isManualInvoiceRaw } from "@/lib/payroll-invoice";
import { orderRefunds } from "@/lib/refund-accounting";
import { orderReview } from "@/lib/payment-flags";
import { payoutKindLabel } from "@/lib/admin/payout-kind";
import { fillBuckets, istDayKeys, istMonthKeys, istMonthLabel, istWeekdayLabel } from "@/lib/admin/revenue";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { gstLine, gstSegmentsLine, gstTaxMinor } from "@/lib/admin/gst-split";
import { auditEntries, promoAuditLine } from "@/lib/admin/payment-audit";
import { loadGstRows } from "@/lib/admin/reports/finance-load";
import { shapeGst } from "@/lib/admin/reports/finance";
import { RowInvoiceButton } from "@/components/admin/row-invoice-button";
import { loadCollected, loadPayoutTotals, loadReceiptBuckets, loadRefundedWithin } from "@/lib/admin/receivables-load";
import { loadTransactionCounts, loadTransactions } from "@/lib/admin/transactions/load";
import { parseTxFilters, parseView, rowNumber, totalTransactions, txAudit, txGst, txStatusLabel, txType, type TxRow, type TxSource, type TxView } from "@/lib/admin/transactions/model";
import { PayoutEditor } from "@/components/admin/payout-editor";
import { getSession } from "@/lib/auth";
import { allows } from "@/lib/admin/permissions";
import { RevenueChart, VolumeBars, type RevenuePoint, type VolumePoint } from "@/components/admin/finance-charts";
import { TransactionControls } from "./transaction-controls";
import { TransactionDetails, type TxDetail } from "./transaction-details";

/**
 * Financial ledger. The old Transactions page, rebuilt: tiles, the revenue and daily-volume charts, then one
 * filterable list. The All tab is every payment in date order (employer, intern, college); the four tabs after it
 * each read one source through the same query (lib/admin/transactions/load.ts). Search, every filter, the sort and
 * the page are URL params, and the CSV export reads the same params, so the file is the population on screen.
 */

const money = (minor: number, currency: string) => formatMoney(minor, currency === "USD" ? "USD" : "INR", { zeroLabel: false });

const split = (m: Money) => formatMoneyTotal(m, "split");

async function loadMetrics() {
  // Received = paid rows (employer orders + intern fees + college seats), outflow = settled payouts; one definition in lib/admin/revenue.
  // Every figure is rupees and dollars apart (never one summed number); GST is the split of each received payment by its own buyer.
  const [collected, payouts, refunded, counts, gstRows] = await Promise.all([loadCollected(), loadPayoutTotals(), loadRefundedWithin(), loadTransactionCounts(), loadGstRows({ since: null, until: null })]);
  return {
    refunded,
    received: collected.received,
    inflowCount: collected.receivedCount,
    outflow: payouts.paidOut,
    outflowIntern: payouts.internPaidOut,
    outflowCollege: payouts.collegePaidOut,
    outflowPaid: payouts.paidOutCount,
    outflowTotal: payouts.totalCount,
    pendingPayouts: payouts.pendingCount,
    gst: shapeGst(gstRows).totals,
    counts,
  };
}

/** Monthly collected revenue (6 India months) and daily paid volume (7 India days), the charts in rupees; dollars are named beside them. */
async function loadCharts(): Promise<{ revenue: RevenuePoint[]; volume: VolumePoint[]; usdMonthlyMinor: number }> {
  const now = new Date();
  const [monthly, daily, monthlyUsd, dailyUsd] = await Promise.all([
    loadReceiptBuckets("month", 6, now),
    loadReceiptBuckets("day", 7, now),
    loadReceiptBuckets("month", 6, now, "USD"),
    loadReceiptBuckets("day", 7, now, "USD"),
  ]);
  return {
    revenue: fillBuckets(istMonthKeys(now, 6), monthly).map((b) => ({ label: istMonthLabel(b.key), totalMinor: b.totalMinor })),
    // Volume counts every paid payment, whatever its currency; only the money plotted is rupees.
    volume: fillBuckets(istDayKeys(now, 7), daily).map((b, i) => ({ label: istWeekdayLabel(b.key), count: b.count + (fillBuckets(istDayKeys(now, 7), dailyUsd)[i]?.count ?? 0), totalMinor: b.totalMinor })),
    usdMonthlyMinor: fillBuckets(istMonthKeys(now, 6), monthlyUsd).reduce((s, b) => s + b.totalMinor, 0),
  };
}

export default async function AdminTransactionsPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const view = parseView(params);

  const [metrics, charts] = await Promise.all([
    loadMetrics().catch((error) => {
      console.error("[admin/transactions] metrics failed", error);
      return null;
    }),
    loadCharts().catch((error) => {
      console.error("[admin/transactions] charts failed", error);
      return null;
    }),
  ]);

  let table: React.ReactNode;
  try {
    table = await LedgerTable({ view, params });
  } catch (error) {
    console.error("[admin/transactions] list failed", error);
    table = (
      <Panel>
        <AdminLoadError what="the ledger" retryHref="/admin/transactions" />
      </Panel>
    );
  }

  const rupees = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
  const counts = metrics?.counts;
  const net = metrics ? { inr: metrics.received.inr - metrics.refunded.inr, usd: metrics.received.usd - metrics.refunded.usd } : null;

  return (
    <div className="space-y-6 lg:space-y-8">
      <AdminPageHeader
        title="Transactions"
        subtitle={
          metrics
            ? `${split(metrics.received)} received (employer orders, intern fees and college seats), ${split(metrics.outflow)} paid out to interns and colleges, ${formatNumber(metrics.pendingPayouts)} ${metrics.pendingPayouts === 1 ? "payout" : "payouts"} waiting for a bank reference.`
            : "Money in from employers, interns and colleges, and money out to interns and colleges."
        }
        action={
          <ButtonLink href="/admin/reports/money" variant="outline" size="sm" className={ADMIN_PILL_SECONDARY}>
            Money in and out
          </ButtonLink>
        }
      />

      {metrics && net ? (
        <StatGrid cols={3}>
          <StatCard label="Total revenue" fit featured value={split(net)} hint="All time: received minus refunds · ₹ and $ kept apart" />
          <StatCard label="Total transactions" value={formatNumber(totalTransactions(metrics.counts))} hint="All payment records, any status" />
          <StatCard
            label="Received"
            fit
            value={split(metrics.received)}
            hint={`${formatNumber(metrics.inflowCount)} paid receipts · gross${metrics.refunded.inr > 0 || metrics.refunded.usd > 0 ? ` · ${split(metrics.refunded)} refunded, net ${split(net)}` : ""}`}
          />
          <StatCard label="GST in received" fit value={rupees(metrics.gst.totalMinor)} hint={`${gstSegmentsLine(metrics.gst, rupees)} · dollar payments are exports, no GST`} />
          <StatCard label="Paid out" fit value={split(metrics.outflow)} hint={`${split(metrics.outflowIntern)} to interns · ${split(metrics.outflowCollege)} to colleges`} />
          <StatCard label="Payouts pending" value={formatNumber(metrics.pendingPayouts)} hint="Waiting for a bank reference" href="/admin/transactions?view=payouts&status=pending" />
          <StatCard
            label="Settlement rate"
            value={metrics.outflowTotal ? `${Math.round((metrics.outflowPaid / metrics.outflowTotal) * 100)}%` : "-"}
            hint={metrics.outflowTotal ? "Payouts settled of all recorded" : "No payouts recorded yet"}
          />
        </StatGrid>
      ) : (
        <Panel>
          <AdminLoadError what="the ledger totals" retryHref="/admin/transactions" />
        </Panel>
      )}

      <div className="grid gap-[var(--admin-gap)] lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Revenue overview" description={charts?.usdMonthlyMinor ? `Monthly revenue in rupees, last 6 months. Dollar receipts in the same months: ${formatMoney(charts.usdMonthlyMinor, "USD", { zeroLabel: false })}, not in the line.` : "Monthly revenue in rupees, last 6 months"} />
          <PanelBody>{charts ? <RevenueChart data={charts.revenue} /> : <ChartError />}</PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="Daily transaction volume" description="Paid transactions per day, last 7 days" />
          <PanelBody>{charts ? <VolumeBars data={charts.volume} /> : <ChartError />}</PanelBody>
        </Panel>
      </div>

      <section className="space-y-4">
        <AdminTabs
          label="Ledger view"
          active={view}
          items={[
            { key: "all", href: "/admin/transactions", label: "All", count: counts ? totalTransactions(counts) : undefined },
            { key: "employer", href: "/admin/transactions?view=employer", label: "Employer payments", count: counts?.employer },
            { key: "intern", href: "/admin/transactions?view=intern", label: "Intern fees", count: counts?.intern },
            { key: "college", href: "/admin/transactions?view=college", label: "College seats", count: counts?.college },
            { key: "payouts", href: "/admin/transactions?view=payouts", label: "Intern payouts", count: counts?.payout },
          ]}
        />
        {table}
      </section>
    </div>
  );
}

const ROW_LINK = "inline-flex items-center gap-1 whitespace-nowrap px-2 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-lg:min-h-11";

function ChartError() {
  return <p className="py-12 text-center text-sm font-medium text-danger">This chart couldn&apos;t be loaded. The tables below are unaffected.</p>;
}

const COMPANY_HEADER: Record<TxView, string> = { all: "Company / college", employer: "Company", intern: "Company", college: "College", payouts: "Company" };
const SOURCE_LABEL: Record<TxSource, string> = { employer: "Employer", intern: "Intern", college: "College", payout: "Payout" };
const CAPTION: Record<TxView, string> = { all: "All transactions", employer: "Employer payments", intern: "Intern activation payments", college: "College seat batches", payouts: "Intern payouts" };

/** The CSV link: this tab and these filters (never the page), read back by the export route through the same parser. */
function exportHref(view: TxView, params: Record<string, string>) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value && !["page", "per", "view", "source"].includes(key)) q.set(key, value);
  q.set("view", view);
  return `/api/admin/transactions/export?${q.toString()}`;
}

/** Where an employer or intern payment's invoice opens (the existing viewer), or why it has none. Seats and payouts have no invoice here. */
function invoiceOf(r: TxRow): TxDetail["invoice"] {
  if (r.source === "employer" && isManualInvoiceRaw(r.raw) && r.invoiceNumber) return { href: "/admin/invoices?tab=payroll", reason: null };
  if (r.source === "employer" || r.source === "intern") return viewInvoice({ kind: r.source, status: r.status, amountMinor: r.amountMinor, invoiceNumber: r.invoiceNumber, orderId: r.txId });
  return null;
}

function companyHref(r: TxRow): string | null {
  if (!r.companyId) return null;
  return r.source === "college" ? `/admin/colleges/${r.companyId}` : `/admin/companies/${r.companyId}`;
}

type Shown = TxRow & { refundedMinor: number; needsReview: boolean; shownStatus: string; invoice: TxDetail["invoice"]; audit: ReturnType<typeof txAudit>; gst: ReturnType<typeof txGst> };

function detailOf(r: Shown): TxDetail {
  const audit = txAudit(r);
  const gst = txGst(r);
  const sign = txType(r) === "credit" ? "+" : "−";
  return {
    amount: `${sign}${money(r.amountMinor, r.currency)}`,
    refunded: r.refundedMinor > 0 ? money(r.refundedMinor, r.currency) : null,
    status: r.shownStatus,
    statusLabel: txStatusLabel(r.shownStatus),
    needsReview: r.needsReview,
    txId: r.txId,
    reference: r.reference,
    date: formatDate(r.at),
    time: r.at ? formatIstClock(r.at) : "-",
    type: txType(r) === "credit" ? "Credit" : "Debit",
    source: SOURCE_LABEL[r.source],
    description: r.description,
    company: r.company || "-",
    intern: r.source === "intern" || r.source === "payout" ? r.person : null,
    internEmail: r.source === "intern" || r.source === "payout" ? r.email : null,
    internPhone: r.source === "intern" || r.source === "payout" ? (r.phone ?? null) : null,
    kind: r.meta?.kind ?? null,
    channel: r.meta?.channel ?? null,
    audit: audit && gst ? auditEntries(audit, gst, (m) => money(m, r.currency)) : null,
    method: r.source === "college" ? (r.method ? r.method.toUpperCase() : "-") : r.source === "payout" ? (r.method ? r.method.toUpperCase() : "-") : gatewayLabel(r.method),
    invoice: r.invoice,
  };
}

async function LedgerTable({ view, params }: { view: TxView; params: Record<string, string> }) {
  const f = parseTxFilters(params);
  const req = parsePageRequest(params);
  const canPay = view === "payouts" && allows((await getSession())?.permissions, ["transactions:write"]);
  const { rows, total } = await loadTransactions(view, f, { limit: req.perPage, offset: req.offset });
  const page = toPage(rows, total, req.page, req.perPage);
  // Money back and review flags live on employer orders only; the stored status stays "paid" (a refund is a contra record).
  const shown: Shown[] = rows.map((r) => {
    const refundedMinor = r.source === "employer" ? orderRefunds({ status: r.status, amountMinor: r.amountMinor, currency: r.currency, raw: r.raw }).refundedMinor : 0;
    return {
      ...r,
      refundedMinor,
      needsReview: r.source === "employer" && orderReview(r.raw).flagged,
      shownStatus: r.source === "employer" ? displayStatus({ status: r.status, amountMinor: r.amountMinor, refundedMinor }) : r.status,
      invoice: invoiceOf(r),
      audit: txAudit(r),
      gst: txGst(r),
    };
  });

  const showCompany = view !== "intern";
  const filtersOn = Boolean(f.q || f.company || f.currency || f.status || f.type || f.channel || f.paid || f.from || f.to || (view === "all" && f.src));
  const basePath = view === "all" ? "/admin/transactions" : `/admin/transactions?view=${view}`;

  return (
    <DataTable
      basePath="/admin/transactions"
      // An empty result keeps the controls but drops `q`, so the table shows our own "clear" (which resets every control), not its search-only one.
      params={rows.length ? params : { ...params, q: "" }}
      page={page.page}
      pages={page.pages}
      total={page.total}
      perPage={page.perPage}
      rows={shown}
      noun="transactions"
      caption={CAPTION[view]}
      searchPlaceholder="Search ID, description, reference, intern…"
      exportHref={exportHref(view, params)}
      extraControls={
        <TransactionControls
          params={params}
          showTypes={view === "all" || view === "employer"}
          showCompany={showCompany}
          showCurrency={view !== "college"}
          showSource={view === "all"}
          companyLabel={view === "college" ? "College" : "Company"}
          sortOptions={[
            { value: "date", label: "Date" },
            { value: "amount", label: "Amount" },
            ...(showCompany ? [{ value: "company", label: COMPANY_HEADER[view] }] : []),
          ]}
        />
      }
      empty={
        filtersOn
          ? { title: "No transactions match", body: "Clear a filter or widen the dates.", action: { href: basePath, label: "Clear filters" } }
          : { title: "No transactions yet", body: "Payments and payouts appear here as they are recorded." }
      }
      columns={[
        { header: <><span className="sr-only">Row number</span><span aria-hidden>#</span></>, cell: (_row, index) => <span className="nums text-text-subtle">{rowNumber(index, req.offset)}</span> },
        { header: "Transaction ID", cell: (row) => <span title={row.txId} className="nums block max-w-[6.5rem] truncate text-[0.8125rem] text-text-subtle max-lg:max-w-none">{row.txId}</span> },
        {
          header: "Date & Time",
          cell: (row) => (
            <>
              <span className="block">{formatDate(row.at)}</span>
              <span className="block text-xs text-text-subtle">{row.at ? formatIstClock(row.at) : "-"}</span>
            </>
          ),
        },
        {
          header: "Description",
          cell: (row) => (
            <>
              <span className="block truncate font-medium">{row.description}</span>
              {row.person && (row.source === "intern" || row.source === "payout") ? <span className="block truncate text-xs text-text-subtle">{row.person}</span> : null}
              {/* What the payment is and how its hires came (lib/admin/payment-kind), under the description. */}
              {row.meta ? <span className="block truncate text-xs text-text-subtle">{[row.meta.kind, row.meta.channel].filter(Boolean).join(" · ")}</span> : null}
            </>
          ),
        },
        {
          header: COMPANY_HEADER[view],
          cell: (row) => {
            const href = companyHref(row);
            if (!row.company) return <span className="text-text-subtle">-</span>;
            return href ? (
              <Link href={href} className="block max-w-[8rem] truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-lg:max-w-none">
                {row.company}
              </Link>
            ) : (
              <span className="block max-w-[8rem] truncate max-lg:max-w-none">{row.company}</span>
            );
          },
        },
        {
          header: "Amount",
          numeric: true,
          cell: (row) => (
            <>
              <span className="font-semibold">
                {txType(row) === "credit" ? "+" : "−"}
                {money(row.amountMinor, row.currency)}
              </span>
              {row.refundedMinor > 0 ? <span className="nums block text-xs font-normal text-text-subtle">refunded {money(row.refundedMinor, row.currency)}</span> : null}
              {row.source === "payout" ? <span className={row.detail === "completion_bonus" ? "block text-xs font-semibold text-foreground" : "block text-xs font-normal text-text-subtle"}>{payoutKindLabel(row.detail)}</span> : null}
              {/* GST rides under the amount (old column order kept); the CGST / SGST / IGST split is in View details. */}
              {row.gst ? (
                <span className="nums block text-xs font-normal text-text-subtle" title={gstLine(row.gst, (m) => money(m, row.currency))}>
                  {row.gst.mode === "export" ? "Export, no GST" : `${row.gst.mode === "intra" ? "CGST + SGST" : "IGST"} ${money(gstTaxMinor(row.gst), row.currency)}`}
                </span>
              ) : null}
              {/* The promo audit rides under the amount: code, percent off and the discount (the amount is the net payable). */}
              {row.audit?.codeLabel ? <span className="nums block max-w-[8.5rem] text-xs font-normal text-text-subtle" title={promoAuditLine(row.audit, (m) => money(m, row.currency))}>{row.audit.codeLabel}{row.audit.recorded ? ` · ${row.audit.discountPercent != null ? `${row.audit.discountPercent}% · ` : ""}−${money(row.audit.discountMinor, row.currency)}` : " · not recorded"}</span> : null}
            </>
          ),
        },
        {
          header: "Status",
          cell: (row) => (
            <span className="inline-flex flex-wrap items-center gap-1">
              <StatusBadge value={row.shownStatus} label={txStatusLabel(row.shownStatus)} />
              {row.needsReview ? <StatusBadge tone="danger" label="Needs review" /> : null}
            </span>
          ),
        },
        {
          header: "Actions",
          pin: "end",
          align: "right",
          cell: (row) => (
            <div className="flex flex-wrap items-center justify-end gap-x-1 gap-y-1 max-lg:justify-start">
              <TransactionDetails tx={detailOf(row)} />
              {/* The same document the customer holds, opened here with Download PDF (the Billing invoice route). */}
              {row.invoice?.href && (row.source === "employer" || row.source === "intern") && !(row.source === "employer" && isManualInvoiceRaw(row.raw)) ? (
                <RowInvoiceButton link={{ kind: row.source, id: row.id }} label={row.txId} text="View invoice" className={ROW_LINK} />
              ) : row.invoice?.href ? (
                <a href={row.invoice.href} className={ROW_LINK}>
                  View invoice
                </a>
              ) : null}
              {row.source === "payout" && row.status === "paid" ? <RowInvoiceButton link={{ kind: "payout", id: row.id }} label={row.txId} text="Payment advice" className={ROW_LINK} /> : null}
              {row.source === "college" && row.invoiceNumber ? <RowInvoiceButton link={{ kind: "college", id: row.id }} label={row.txId} text="View invoice" className={ROW_LINK} /> : null}
              {canPay && row.source === "payout" && row.status === "pending" ? <PayoutEditor payoutId={row.id} initialReference={row.reference || null} status={row.status} /> : null}
            </div>
          ),
        },
      ]}
    />
  );
}
