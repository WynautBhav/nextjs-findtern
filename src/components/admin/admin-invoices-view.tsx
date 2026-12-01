import Link from "next/link";

import { DataTable, IdentityCell, parseSort, type Column } from "@/components/admin/data-table";
import { InvoiceCsvButton, InvoiceRowActions } from "@/components/admin/invoice-actions";
import { DateRangeForm } from "@/components/admin/report-range";
import { Panel } from "@/components/admin/panel";
import { StatCard, StatGrid } from "@/components/admin/stat-card";
import { StatusBadge } from "@/components/admin/status-badge";
import {
  addressMissing,
  CHANNEL_KEY,
  displayInvoiceNumber,
  displayStatus,
  feeSegments,
  type FeeSegmentKey,
  filterInvoiceRows,
  gatewayLabel,
  gstOfRow,
  INVOICE_KINDS,
  isWaivedRow,
  invoiceFilters,
  KIND_KEY,
  ledgerGst,
  PAID_BY,
  PAID_BY_LABEL,
  promoAuditOfRow,
  promoCodeOptions,
  sortInvoiceRows,
  type AdminInvoiceRow,
  type InvoiceKind,
  type InvoiceLayout,
  type InvoiceSort,
} from "@/lib/admin/invoice-rows";
import { parsePageRequest, toQueryString } from "@/lib/admin/params";
import { ledgerTotals } from "@/lib/admin/revenue";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { formatMoneyTotal } from "@/lib/admin/billing/currency";
import { gstLine, gstSegmentsLine, gstTaxMinor } from "@/lib/admin/gst-split";
import type { InvoiceSeller } from "@/lib/invoice";

export type { AdminInvoiceRow };

/**
 * The admin payment ledgers on one component: Orders (employer checkouts or college seat orders, one row per order),
 * Intern invoices and Employer invoices (one row per invoice). `layout` picks the old tab's column order and tiles;
 * `kind` says whose money it is.
 *
 * Filters live in the URL (search, status, currency, promo, code, paid by, dates, sort, page), so a filtered view can
 * be shared and the pager is real. The rows are few hundred at most, so they are filtered in memory on the server
 * from the full set the page loaded; the CSV button exports every row the filters keep, not just the visible page.
 */
export function AdminInvoicesView({
  kind,
  layout,
  rows,
  seller,
  params,
  basePath,
  uncounted,
  settledOnly = false,
}: {
  kind: InvoiceKind;
  layout: InvoiceLayout;
  rows: AdminInvoiceRow[];
  seller: InvoiceSeller;
  params: Record<string, string>;
  basePath: string;
  /** Row ids that are listed but are not customers' money (test employers). */
  uncounted?: ReadonlySet<string>;
  /** Every row is a received payment (the Employer invoices tab), so Pending and Failed are not offered as statuses. */
  settledOnly?: boolean;
}) {
  const k = INVOICE_KINDS[kind];
  const orders = layout === "orders";
  const college = kind === "college";
  const req = parsePageRequest(params);
  const sort = parseSort<InvoiceSort>(params, ["date", "amount", "party"], { key: "date", dir: "desc" });
  const filtered = sortInvoiceRows(filterInvoiceRows(rows, invoiceFilters(params), k.invoicePrefix), sort.key, sort.dir);
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = filtered.slice((page - 1) * req.perPage, page * req.perPage);
  const offset = (page - 1) * req.perPage;

  // Rupees and dollars side by side, never one summed figure. Over the filtered rows, so the tiles agree with the table
  // under them. Paid, discounts and pending come from the one money layer (lib/admin/revenue): paid payment rows only, so
  // they reconcile with Transactions, Reports and the Dashboard. GST is the split of the received rows (CGST, SGST, IGST).
  const totals = ledgerTotals(filtered, uncounted);
  const gstTotals = ledgerGst(filtered, uncounted);

  const money = (minor: number, currency: string) => formatMoney(minor, currency === "USD" ? "USD" : "INR", { zeroLabel: false });
  const rupees = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
  const codes = promoCodeOptions(rows);
  const none = <span className="text-text-subtle">—</span>;
  const employer = kind === "employer";
  const noun = kind === "intern" ? "payments" : orders ? "orders" : "invoices";

  const numberCol: Column<AdminInvoiceRow> = {
    header: <span>#</span>,
    label: "No.",
    className: "nums w-10 text-text-subtle",
    cell: (_r, i) => String(offset + i + 1).padStart(2, "0"),
  };
  const orderIdCol: Column<AdminInvoiceRow> = {
    header: "Order ID",
    cell: (r) => {
      const n = displayInvoiceNumber(r, k.invoicePrefix);
      return (
        <div className="min-w-0">
          <span className="nums block max-w-28 truncate text-[0.8125rem]" title={r.orderId}>{r.orderId}</span>
          {n ? <span className="nums block max-w-28 truncate text-xs text-text-subtle">{n}</span> : null}
        </div>
      );
    },
  };
  const invoiceNoCol: Column<AdminInvoiceRow> = {
    header: "Invoice No.",
    cell: (r) => {
      const n = displayInvoiceNumber(r, k.invoicePrefix);
      return n ? <span className="nums block max-w-40 truncate" title={n}>{n}</span> : none;
    },
  };
  const partyCol = (header: string): Column<AdminInvoiceRow> => ({
    header,
    sort: "party",
    cell: (r) => (
      <IdentityCell
        name={r.partyName}
        id={r.partyId}
        href={`${k.hrefBase}/${r.partyId}`}
        size="sm"
        className="max-w-44"
        sub={kind === "intern" ? displayInvoiceNumber(r, k.invoicePrefix) && <span className="nums">{displayInvoiceNumber(r, k.invoicePrefix)}</span> : undefined}
      />
    ),
  });
  const emailCol: Column<AdminInvoiceRow> = {
    header: "Email",
    cell: (r) => <span className="block max-w-40 truncate text-text-subtle" title={r.partyEmail}>{r.partyEmail}</span>,
  };
  const whatCol = (header: string): Column<AdminInvoiceRow> => ({
    header: employer ? `${header} / type` : header,
    cell: (r) =>
      college ? (
        <div className="whitespace-nowrap">
          <p className="nums whitespace-nowrap">{formatNumber(r.seats ?? 0)} seats</p>
          <p className="nums whitespace-nowrap text-xs text-text-subtle">{formatNumber(r.seatsUsed ?? 0)} redeemed</p>
        </div>
      ) : (
        <div className="min-w-0">
          {r.interns ? <span className="block max-w-44 truncate" title={r.interns.split("; ").join(", ")}>{r.interns.split("; ").join(", ")}</span> : none}
          {/* What the payment is and how its hires came (lib/admin/payment-kind), under the interns. */}
          {employer && r.kind ? <span className="block max-w-44 truncate text-xs text-text-subtle">{[r.kind, r.channel].filter(Boolean).join(" · ")}</span> : null}
        </div>
      ),
  });
  const amountCol: Column<AdminInvoiceRow> = {
    header: "Amount",
    align: "right",
    sort: "amount",
    cell: (r) => (
      <div className="whitespace-nowrap">
        <p className="nums font-semibold text-foreground">{money(r.amountMinor, r.currency)}</p>
        {isWaivedRow(r) ? <p className="nums text-xs text-text-subtle">list value waived {money(r.waivedMinor ?? 0, r.currency)}</p> : null}
        {(r.refundedMinor ?? 0) > 0 ? <p className="nums text-xs text-text-subtle">refunded {money(r.refundedMinor ?? 0, r.currency)} · net {money(Math.max(0, r.amountMinor - (r.refundedMinor ?? 0)), r.currency)}</p> : null}
        {/* Orders has no discount or promo column of its own: the audit rides under the amount (the amount is the net payable). */}
        {orders && ((r.discountMinor ?? 0) > 0 || r.promoCode) ? <PromoLine row={r} money={money} /> : null}
      </div>
    ),
  };
  // GST on the discounted net, split the way it was charged: CGST + SGST for a Rajasthan buyer, IGST elsewhere, Export for a dollar buyer.
  // GST on the discounted net, as the old tabs showed it, with how it was charged under it (full split in the tooltip and Details).
  const gstCol = (header: string): Column<AdminInvoiceRow> => ({
    header,
    align: "right",
    cell: (r) => {
      if (r.amountMinor <= 0) return none;
      const g = gstOfRow(r);
      if (g.mode === "export") return <span className="text-xs text-text-subtle">Export</span>;
      return (
        <div className="whitespace-nowrap" title={gstLine(g, (m) => money(m, r.currency))}>
          <p className="nums">{money(gstTaxMinor(g), r.currency)}</p>
          <p className="text-xs text-text-subtle">{g.mode === "intra" ? "CGST + SGST" : "IGST"}</p>
        </div>
      );
    },
  });
  const discountCol: Column<AdminInvoiceRow> = {
    header: "Discount",
    align: "right",
    cell: (r) => ((r.discountMinor ?? 0) > 0 ? <span className="nums whitespace-nowrap font-semibold text-success">{money(r.discountMinor ?? 0, r.currency)}</span> : none),
  };
  const promoCol: Column<AdminInvoiceRow> = {
    header: "Promo code",
    cell: (r) => {
      const a = promoAuditOfRow(r);
      if (!a.codeLabel) return none;
      return (
        <div className="max-w-32">
          <span className="block truncate text-text-subtle" title={a.codeLabel}>{a.codeLabel}</span>
          <span className="nums block text-xs text-text-subtle">{a.recorded ? (a.discountPercent != null ? `${a.discountPercent}% off` : "discount") : "not recorded"}</span>
        </div>
      );
    },
  };
  const collegeCol: Column<AdminInvoiceRow> = {
    header: "College",
    cell: (r) =>
      r.paidBy === "college" ? (
        <span className="block max-w-40 truncate" title={r.collegeName ?? undefined}>{r.collegeName ?? "College"}</span>
      ) : (
        none
      ),
  };
  const statusCol: Column<AdminInvoiceRow> = {
    header: "Status",
    cell: (r) => (
      <div className="flex flex-col items-start gap-1">
        <span className="inline-flex flex-wrap items-center gap-1">
          <StatusBadge value={displayStatus(r)} />
          {isWaivedRow(r) ? <StatusBadge tone="success" label="Complimentary (full waiver)" /> : null}
          {r.needsReview ? <span title={r.reviewReasons?.join(". ")}><StatusBadge tone="danger" label="Needs review" /></span> : null}
          {r.flagOnly ? <StatusBadge tone="neutral" label="Marked paid" /> : null}
          {kind === "intern" && addressMissing(r) ? <span title="No state or PIN on file: taxed as IGST. Ask the student to add them."><StatusBadge tone="warning" label="Address missing" /></span> : null}
        </span>
        {orders && kind !== "intern" && !isWaivedRow(r) && r.gateway ? <span className="text-xs text-text-subtle">{gatewayLabel(r.gateway)}</span> : null}
      </div>
    ),
  };
  const dateCell = (iso: string | null | undefined) => (iso ? <span className="nums whitespace-nowrap">{formatDate(iso)}</span> : none);
  const actionsCol: Column<AdminInvoiceRow> = {
    header: <span className="sr-only">Actions</span>,
    pin: "end",
    className: "text-right",
    cell: (r) => <InvoiceRowActions row={r} kind={kind} layout={layout} seller={seller} />,
  };

  // The old tabs' column order, 1:1; what the new app added rides inside the cells or after them.
  const columns: Column<AdminInvoiceRow>[] = orders
    ? [
        numberCol,
        orderIdCol,
        partyCol(college ? "College" : "Employer"),
        whatCol(college ? "Students" : "Intern"),
        amountCol,
        gstCol("GST 18%"),
        statusCol,
        { header: "Order date", sort: "date", cell: (r) => dateCell(r.createdAt) },
        { header: "Paid date", cell: (r) => dateCell(r.paidAt) },
        actionsCol,
      ]
    : kind === "intern"
      ? [
          numberCol,
          partyCol("Intern name"),
          emailCol,
          amountCol,
          gstCol("GST (18%)"),
          discountCol,
          promoCol,
          collegeCol,
          statusCol,
          { header: "Date", sort: "date", cell: (r) => dateCell(r.paidAt ?? r.createdAt) },
          actionsCol,
        ]
      : [
          numberCol,
          invoiceNoCol,
          partyCol(college ? "College" : "Company"),
          emailCol,
          whatCol(college ? "Students" : "Intern"),
          amountCol,
          gstCol("GST (18%)"),
          ...(college ? [] : [discountCol, promoCol]),
          statusCol,
          { header: "Date", sort: "date", cell: (r) => dateCell(r.paidAt ?? r.createdAt) },
          actionsCol,
        ];

  const split = (m: Parameters<typeof formatMoneyTotal>[0]) => formatMoneyTotal(m, "split");
  const tiles = [
    <StatCard
      key="total"
      fit
      label={kind === "intern" ? "Total payments" : orders ? "Total orders" : "Total invoices"}
      value={formatNumber(total)}
      hint={uncounted?.size ? "Test employers are listed, not counted as revenue" : "Under the filters below"}
      tone="neutral"
    />,
    <StatCard
      key="paid"
      fit
      featured
      label="Paid"
      value={split(totals.collected)}
      hint={`${formatNumber(totals.collectedCount)} paid ${totals.collectedCount === 1 ? noun.replace(/s$/, "") : noun} · gross, before refunds · ₹ and $ kept apart${totals.markedPaidCount ? ` · ${formatNumber(totals.markedPaidCount)} marked paid elsewhere, not counted` : ""}`}
      tone="neutral"
    />,
    <StatCard
      key="pending"
      fit
      label="Pending"
      value={split(totals.notCollected)}
      hint={settledOnly ? "Unpaid checkouts are listed under Orders" : `${formatNumber(totals.notCollectedCount)} unpaid, failed or abandoned`}
      tone="neutral"
    />,
    <StatCard key="gst" fit label="GST in paid" value={rupees(gstTotals.totalMinor)} hint={`${gstSegmentsLine(gstTotals, rupees)} · dollar orders are exports, no GST`} tone="neutral" />,
    ...(totals.refunded.inr > 0 || totals.refunded.usd > 0
      ? [<StatCard key="refunded" fit label="Refunded" value={split(totals.refunded)} hint={`Net paid ${split(totals.netCollected)}`} tone="neutral" />]
      : []),
    ...(college
      ? []
      : [<StatCard key="discounts" fit label="Discounts given" value={split(totals.discount)} hint="Promo codes and legacy discounts on paid rows" tone="neutral" />]),
    ...(totals.waivedCount
      ? [
          <StatCard
            key="waived"
            fit
            label="Waived"
            value={split(totals.waived ?? { inr: 0, usd: 0 })}
            hint={`${formatNumber(totals.waivedCount)} complimentary ${totals.waivedCount === 1 ? "order" : "orders"} (full-waiver code) · not money received`}
            tone="neutral"
          />,
        ]
      : []),
  ];

  const statusOptions = [
    { value: "paid", label: "Paid" },
    ...(settledOnly ? [] : [{ value: "created", label: "Pending" }, { value: "failed", label: "Failed" }]),
    ...(settledOnly || college ? [] : [{ value: "cancelled", label: "Cancelled" }]),
    { value: "refunded", label: "Has a refund" },
    ...(kind === "employer" ? [{ value: "review", label: "Needs review" }] : []),
  ];
  const statusFilter = { key: "status", label: "Status", options: statusOptions };
  // Employer payments: what it is, how its hires came, did the money arrive (lib/admin/payment-kind).
  const typeFilters = employer
    ? [
        { key: "type", label: "Type", options: Object.entries(KIND_KEY).filter(([k]) => k !== "other").map(([value, label]) => ({ value, label })) },
        { key: "channel", label: "Channel", options: Object.entries(CHANNEL_KEY).map(([value, label]) => ({ value, label })) },
        ...(settledOnly ? [] : [{ key: "paid", label: "Payment", options: [{ value: "paid", label: "Paid" }, { value: "pending", label: "Pending" }] }]),
      ]
    : [];
  const currencyFilter = { key: "currency", label: "Currency", options: [{ value: "INR", label: "INR" }, { value: "USD", label: "USD" }] };
  const promoFilters = college
    ? []
    : [
        { key: "promo", label: "Promo", options: [{ value: "with", label: "Promo applied" }, { value: "without", label: "No promo" }] },
        ...(codes.length ? [{ key: "code", label: "Code", options: codes.map((c) => ({ value: c, label: c })) }] : []),
      ];
  const paidByFilter = { key: "paidby", label: "Paid by", options: PAID_BY.map((p) => ({ value: p, label: PAID_BY_LABEL[p] })) };
  const internFilters = [
    paidByFilter,
    { key: "collegeroute", label: "College route", options: [{ value: "code", label: "College code" }, { value: "other", label: "Other route (TPO / drive / roster)" }] },
    { key: "address", label: "Address", options: [{ value: "missing", label: "Missing: taxed as IGST" }] },
  ];
  // Orders: currency, status, then the promo filters; the invoice tabs: status, promo, code, then what each adds.
  const filters = orders
    ? [...(college ? [] : [currencyFilter]), statusFilter, ...typeFilters, ...promoFilters]
    : [statusFilter, ...typeFilters, ...promoFilters, ...(kind === "intern" ? [currencyFilter, ...internFilters] : college ? [] : [currencyFilter])];

  // Intern fees: who covered each paid fee. Over every filter except status and the two that pick a segment, so a segment's
  // count is the list its link opens (the same filters, plus Paid and that segment).
  const segments = kind === "intern" ? feeSegments(filterInvoiceRows(rows, { ...invoiceFilters(params), status: "", paidBy: "", collegeRoute: "" }, k.invoicePrefix)) : [];
  const SEGMENT_QUERY: Record<FeeSegmentKey, { paidby: string; collegeroute: string }> = {
    self: { paidby: "self", collegeroute: "" },
    promo: { paidby: "promo", collegeroute: "" },
    college_code: { paidby: "college", collegeroute: "code" },
    college_other: { paidby: "college", collegeroute: "other" },
    waived: { paidby: "waived", collegeroute: "" },
  };
  const segmentMoney = (inrMinor: number, usdMinor: number) =>
    [inrMinor > 0 || usdMinor === 0 ? rupees(inrMinor) : "", usdMinor > 0 ? formatMoney(usdMinor, "USD", { zeroLabel: false }) : ""].filter(Boolean).join(" + ");

  const range = <DateRangeForm params={params} />;
  const placeholder = college
    ? orders
      ? "Search college, order ID or invoice…"
      : "Search college, invoice or order…"
    : kind === "intern"
      ? "Search name, email or invoice no.…"
      : orders
        ? "Search company, order ID, intern or invoice…"
        : "Search company, email, invoice no. or order ID…";

  return (
    <div className="space-y-[var(--admin-gap)] lg:space-y-6">
      <StatGrid cols={tiles.length <= 3 ? 3 : tiles.length === 4 ? 4 : tiles.length <= 6 ? 6 : 4}>{tiles}</StatGrid>

      {segments.length ? (
        <Panel aria-labelledby="fee-segments">
          <h2 id="fee-segments" className="text-sm font-medium text-text-subtle">Who covered the fee</h2>
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
            {segments.map((s) => (
              <li key={s.key} className="min-w-0">
                <Link
                  href={`${basePath}${toQueryString({ ...params, ...SEGMENT_QUERY[s.key], status: "paid", page: "" })}`}
                  className="group block rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                >
                  <span className="block text-[0.8125rem] leading-snug text-text-subtle group-hover:text-foreground">{s.label}</span>
                  <span className="nums mt-1 block text-2xl font-semibold tracking-tight text-foreground">{formatNumber(s.count)}</span>
                  <span className="nums block text-[0.8125rem] text-text-subtle">{segmentMoney(s.inrMinor, s.usdMinor)} received</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <DataTable
        basePath={basePath}
        params={params}
        page={page}
        pages={pages}
        total={total}
        perPage={req.perPage}
        rows={shown}
        rowKey={(r) => r.id}
        columns={columns}
        density="compact"
        noun={noun}
        caption={kind === "intern" ? "Intern activation payments" : `${college ? "College" : "Employer"} ${orders ? "orders" : "invoices"}`}
        searchPlaceholder={placeholder}
        filters={filters}
        extraBefore={orders ? range : undefined}
        extraControls={
          <div className="flex flex-wrap items-end gap-2">
            {orders ? null : range}
            <InvoiceCsvButton rows={filtered} kind={kind} layout={layout} />
          </div>
        }
        empty={{
          title: rows.length ? "Nothing matches these filters" : `No ${noun} yet`,
          body: rows.length
            ? "Clear a filter or widen the dates to see more."
            : college
              ? "Orders appear here when a college is sold seats for a drive."
              : kind === "employer"
                ? orders
                  ? "Orders appear here when an employer starts checkout."
                  : "Invoices appear here when an employer pays an order."
                : "Activation payments appear here when an intern pays the fee.",
          action: rows.length ? { href: college ? `${basePath}?source=college` : basePath, label: "Clear filters" } : undefined,
        }}
      />
    </div>
  );
}

/** The promo audit under an amount: code (or "College code: X"), percent off and the amount, with the net payable the amount above it already is. */
function PromoLine({ row, money }: { row: AdminInvoiceRow; money: (minor: number, currency: string) => string }) {
  const a = promoAuditOfRow(row);
  if (!a.codeLabel) return null;
  return (
    <p className="nums text-xs text-text-subtle" title="The amount above is the net payable, GST included">
      <span className="font-semibold text-foreground">{a.codeLabel}</span>
      {a.recorded ? `${a.discountPercent != null ? ` · ${a.discountPercent}%` : ""} · −${money(a.discountMinor, row.currency)}` : " · discount not recorded"}
    </p>
  );
}

