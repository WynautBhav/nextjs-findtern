"use client";

import { FILTER_BUTTON, FilterField } from "@/components/admin/filter-controls";
import { useState } from "react";
import { Download, Eye, FileText, Loader2, Mail } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { PersonLine } from "@/components/admin/person-line";
import { InvoicePreviewDialog, type InvoiceDoc } from "@/components/admin/invoice-preview";
import { StatusBadge } from "@/components/admin/status-badge";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import { downloadCsv } from "@/lib/admin/csv";
import { invoiceCsvColumns } from "@/lib/admin/invoice-csv";
import {
  displayInvoiceNumber,
  displayStatus,
  gatewayLabel,
  gstOfRow,
  hasInvoiceDoc,
  INVOICE_KINDS,
  PAID_BY_LABEL,
  promoAuditOfRow,
  type AdminInvoiceRow,
  type InvoiceKind,
  type InvoiceLayout,
} from "@/lib/admin/invoice-rows";
import { formatDate, formatMoney } from "@/lib/format";
import { auditEntries } from "@/lib/admin/payment-audit";
import { taxInvoiceHtml, type InvoiceSeller } from "@/lib/invoice";
import { adminInvoiceInput } from "@/lib/admin/invoice-print";
import { isSettledStatus } from "@/lib/refund-accounting";
import { RecordRefundButton } from "@/components/admin/record-refund-dialog";

/** Tonal pill actions, as the table toolbar's (no outline); 44px on touch. */
export const PILL =
  "apple-spring inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 touch:min-h-11";
export const PILL_TONAL = cn(PILL, "bg-[color:var(--admin-panel-2)] hover:bg-[color:var(--admin-bar-tint)]");
export const PILL_QUIET = cn(PILL, "hover:bg-[color:var(--admin-panel-2)]");

/**
 * Row actions for the admin ledgers (Orders, Intern invoices, Employer invoices): View invoice (an in-page preview with
 * Open in new tab and Download PDF; paid rows with an invoice only, ADM-06) and View details. Client-side because the PDF
 * is rendered in the browser. A college order's invoice is the seat batch's, fetched from the Billing invoice route.
 */

const money = (minor: number, currency: string) => formatMoney(minor, currency === "USD" ? "USD" : "INR", { zeroLabel: false });
const failure = "The invoice could not be loaded. Try again.";

export function InvoiceRowActions({ row, kind, layout, seller }: { row: AdminInvoiceRow; kind: InvoiceKind; layout: InvoiceLayout; seller: InvoiceSeller }) {
  const k = INVOICE_KINDS[kind];
  const orders = layout === "orders";
  const [details, setDetails] = useState(false);
  const [preview, setPreview] = useState(false);
  const [doc, setDoc] = useState<InvoiceDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const invoiceable = hasInvoiceDoc(row);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const number = displayInvoiceNumber(row, k.invoicePrefix);
  const label = `${row.partyName}${number ? ` · ${number}` : ""}`;

  async function openInvoice() {
    setDetails(false);
    setPreview(true);
    setError(null);
    setSent(null);
    setDoc(null);
    if (!row.invoiceBatchId) {
      setDoc({ html: taxInvoiceHtml(adminInvoiceInput(row, kind, seller)), fileName: `Invoice-${row.orderId.slice(-8).toUpperCase()}.pdf` });
      return;
    }
    try {
      const res = await csrfFetch(`/api/admin/billing/invoice?kind=college&id=${encodeURIComponent(row.invoiceBatchId)}`);
      const body = (await res.json().catch(() => ({}))) as Partial<InvoiceDoc> & { error?: string };
      if (res.ok && body.html) setDoc({ html: body.html, fileName: body.fileName ?? "Invoice.pdf" });
      else setError(body.error ?? failure);
    } catch {
      setError(failure);
    }
  }

  // Employer orders only: the mail goes to the company's address on the order.
  async function resend() {
    setSending(true);
    setError(null);
    setSent(null);
    try {
      const res = await csrfFetch(`/api/admin/orders/${encodeURIComponent(row.orderId)}/resend-invoice`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) setSent(`Sent to ${row.partyEmail}`);
      else setError(body.error ?? "The invoice could not be sent.");
    } catch {
      setError("The invoice could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  const resendButton =
    kind === "employer" && invoiceable ? (
      <button type="button" onClick={resend} disabled={sending} className={buttonClass({ variant: "outline", size: "md" })}>
        {sending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Mail className="size-4" aria-hidden />}
        Resend
      </button>
    ) : null;

  const invoiceButton = invoiceable ? (
    <button type="button" onClick={openInvoice} className={PILL_TONAL}>
      <FileText className="size-3.5 shrink-0" aria-hidden />
      {orders ? "View invoice" : "Invoice"}
    </button>
  ) : null;
  const detailsButton = (
    <button type="button" onClick={() => setDetails(true)} className={PILL_QUIET}>
      <Eye className="size-3.5 shrink-0" aria-hidden />
      {orders ? "View details" : "Details"}
    </button>
  );

  // The details window's lines, one list for the screen and its CSV.
  const status = displayStatus(row);
  const detailRows: DetailRow[] = [
    { label: "Order ID", text: row.orderId, node: <span className="nums text-xs break-all">{row.orderId}</span> },
    { label: "Status", text: status, node: <StatusBadge value={status} /> },
    { label: k.party === "Company" ? "Employer" : k.party, text: [row.partyName, row.partyEmail || "No email", row.partyPhone || "No phone"].join(" · "), node: <PersonLine name={row.partyName} email={row.partyEmail === "-" ? null : row.partyEmail} phone={row.partyPhone} className="text-right" /> },
    ...(row.interns ? [{ label: "Interns", text: row.interns.split("; ").join(", ") }] : []),
    ...(row.seats !== undefined ? [{ label: "Seats", text: `${row.seats} bought · ${row.seatsUsed ?? 0} redeemed` }] : []),
    ...(row.collegeName ? [{ label: "College", text: row.collegeName }] : []),
    ...(row.paidBy ? [{ label: "Paid by", text: PAID_BY_LABEL[row.paidBy] }] : []),
    { label: "Amount", text: money(row.amountMinor, row.currency), node: <span className="nums font-semibold">{money(row.amountMinor, row.currency)}</span> },
    { label: "Payment method", text: gatewayLabel(row.gateway) },
    { label: "Created", text: formatDate(row.createdAt) },
    { label: "Paid at", text: row.paidAt ? formatDate(row.paidAt) : "-" },
    { label: "Invoice no.", text: number ?? (row.flagOnly ? "No invoice (marked paid by an admin)" : row.status === "paid" ? "No invoice (nothing was charged)" : "No invoice (not paid)") },
    { label: "Payment ID", text: row.paymentId || "Not captured", node: <span className="nums text-xs break-all">{row.paymentId || "Not captured"}</span> },
    // Promo audit and the GST on the discounted net, the same rows every payment view shows (lib/admin/payment-audit).
    ...auditEntries(promoAuditOfRow(row), gstOfRow(row), (m) => money(m, row.currency)).map((e) => ({ label: e.label, text: e.value, node: <span className="nums">{e.value}</span> })),
    ...(row.kind ? [{ label: "Type", text: row.kind }] : []),
    ...(row.channel ? [{ label: "Channel", text: row.channel }] : []),
    ...((row.creditMinor ?? 0) > 0 ? [{ label: "Credit from bonus", text: `−${money(row.creditMinor ?? 0, row.currency)}` }] : []),
    ...(row.timesheetCredits ?? []).map((c) => ({ label: c.label, text: `− ${money(c.minor, row.currency)}` })),
    ...((row.refundedMinor ?? 0) > 0 ? [{ label: "Refunded", text: `${money(row.refundedMinor ?? 0, row.currency)} · net ${money(Math.max(0, row.amountMinor - (row.refundedMinor ?? 0)), row.currency)}` }] : []),
    ...(row.reviewReasons?.length ? [{ label: "Needs review", text: row.reviewReasons.join(". "), node: <span className="text-danger">{row.reviewReasons.join(". ")}</span> }] : []),
  ];

  return (
    <div className="flex flex-col items-end gap-0.5">
      {orders ? detailsButton : invoiceButton}
      {orders ? invoiceButton : detailsButton}

      <InvoicePreviewDialog
        open={preview}
        onOpenChange={setPreview}
        label={label}
        doc={doc}
        error={error}
        extra={
          <>
            {sent ? <span role="status" className="text-sm font-medium text-brand-700">{sent}</span> : null}
            {resendButton}
          </>
        }
      />

      <Dialog open={details} onOpenChange={setDetails}>
        <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto">
          <DialogHeader className="pr-10">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <DialogTitle className="text-lg font-semibold text-ink-900">{orders ? "Order details" : "Payment details"}</DialogTitle>
                <DialogDescription className="mt-1.5 text-sm text-ink-600">{k.description}</DialogDescription>
              </div>
              <DialogExport name={`${orders ? "order" : "payment"}-${row.orderId}`} rows={detailRows} columns={DETAIL_COLUMNS} />
            </div>
          </DialogHeader>
          <dl className="divide-y divide-ink-100 text-sm">
            {detailRows.map((d) => (
              <Detail key={`${d.label}-${d.text}`} label={d.label}>
                {d.node ?? d.text}
              </Detail>
            ))}
          </dl>
          {kind === "employer" ? <GatewayPayload orderId={row.orderId} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {invoiceable ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={openInvoice} className={PILL_TONAL}>
                  <FileText className="size-3.5 shrink-0" aria-hidden />
                  View invoice
                </button>
              </span>
            ) : (
              <span className="text-sm text-ink-600">No tax invoice for unpaid, ₹0 or marked-paid rows.</span>
            )}
            <span className="flex flex-wrap items-center gap-2">
              {kind === "employer" && isSettledStatus(row.status) ? (
                <RecordRefundButton orderId={row.orderId} currency={row.currency} leftMinor={Math.max(0, row.amountMinor - (row.refundedMinor ?? 0))} party={row.partyName} className={PILL_TONAL} />
              ) : null}
              <button type="button" onClick={() => setDetails(false)} className={buttonClass({ variant: "light", size: "sm" })}>
                Close
              </button>
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type DetailRow = { label: string; text: string; node?: React.ReactNode };
const DETAIL_COLUMNS = [
  { header: "Field", value: (r: DetailRow) => r.label },
  { header: "Value", value: (r: DetailRow) => r.text },
];

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-6 py-2.5">
      <dt className="shrink-0 text-ink-600">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-ink-900">{children}</dd>
    </div>
  );
}

/** The raw gateway payload of an employer order, collapsed; fetched when first opened (never shipped with the page). */
function GatewayPayload({ orderId }: { orderId: string }) {
  const [state, setState] = useState<{ text: string } | { error: string } | null>(null);

  async function load() {
    if (state && "text" in state) return;
    setState(null);
    try {
      const res = await csrfFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/payload`);
      const body = (await res.json().catch(() => ({}))) as { payload?: unknown; error?: string };
      setState(res.ok ? { text: JSON.stringify(body.payload ?? {}, null, 2) } : { error: body.error ?? "The payload could not be loaded." });
    } catch {
      setState({ error: "The payload could not be loaded. Check your connection and try again." });
    }
  }

  return (
    <details onToggle={(e) => e.currentTarget.open && void load()} className="rounded-lg bg-[color:var(--admin-panel-2)] px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium text-ink-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Gateway payload</summary>
      {state === null ? (
        <p role="status" className="flex items-center gap-2 py-2 text-ink-600">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading
        </p>
      ) : "error" in state ? (
        <p role="alert" className="py-2 text-danger">{state.error}</p>
      ) : (
        <pre tabIndex={0} aria-label="Gateway payload" className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs text-ink-900 focus-visible:outline-2 focus-visible:outline-ring">{state.text}</pre>
      )}
    </details>
  );
}

/** CSV of every row the current filters keep (not just this page). */
export function InvoiceCsvButton({ rows, kind, layout }: { rows: AdminInvoiceRow[]; kind: InvoiceKind; layout: InvoiceLayout }) {
  const name = layout === "invoices" && kind !== "intern" ? `${kind}-invoices` : INVOICE_KINDS[kind].csv;
  return (
    <FilterField>
      <button type="button" onClick={() => downloadCsv(name, rows, invoiceCsvColumns(kind, layout))} className={FILTER_BUTTON}>
        <Download className="size-4" aria-hidden />
        Export CSV
      </button>
    </FilterField>
  );
}
