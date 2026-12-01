import { formatIstStamp } from "../format.ts";
import { LUT_NUMBER } from "../gst.ts";
import type { CsvColumn } from "./csv.ts";
import { gstCsvCells } from "./gst-split.ts";
import { promoCsvCells } from "./payment-audit.ts";
import { addressMissing, displayInvoiceNumber, gstOfRow, INVOICE_KINDS, PAID_BY_LABEL, promoAuditOfRow, type AdminInvoiceRow, type InvoiceKind, type InvoiceLayout } from "./invoice-rows.ts";

const gstSplit = gstOfRow;
const gstBase = (r: AdminInvoiceRow) => gstSplit(r).baseMinor;
const rupees = (minor: number) => (minor / 100).toFixed(2);
const day = (iso: string | null | undefined) => formatIstStamp(iso).slice(0, 10);

/**
 * The Orders / Invoices exports: money in major units with 2 decimals in the row's own currency, India time.
 * Each layout starts with the old tab's headers in the old order; what the new app added (refunds, review flags, the
 * promo detail, the LUT number) follows, so an accountant's old column positions still hold.
 */
export function invoiceCsvColumns(kind: InvoiceKind, layout: InvoiceLayout = kind === "intern" ? "invoices" : "orders"): CsvColumn<AdminInvoiceRow>[] {
  const k = INVOICE_KINDS[kind];
  const refunded = (r: AdminInvoiceRow) => Math.min(r.refundedMinor ?? 0, r.amountMinor);
  const number = (r: AdminInvoiceRow) => displayInvoiceNumber(r, k.invoicePrefix) ?? "";
  const what: CsvColumn<AdminInvoiceRow> =
    kind === "college" ? { header: "Students", value: (r) => r.seats ?? "" } : { header: kind === "employer" ? (layout === "orders" ? "Intern Name" : "Intern") : "", value: (r) => r.interns ?? "" };
  const gst = (r: AdminInvoiceRow) => r.amountMinor - gstBase(r);

  const review: CsvColumn<AdminInvoiceRow>[] = [
    { header: "Needs review", value: (r) => (r.needsReview ? "yes" : "") },
    { header: "Review reasons", value: (r) => (r.reviewReasons ?? []).join("; ") },
  ];
  const stamps: CsvColumn<AdminInvoiceRow>[] = [
    { header: "Paid at (IST)", value: (r) => formatIstStamp(r.paidAt) },
    { header: "Created at (IST)", value: (r) => formatIstStamp(r.createdAt) },
    // Findtern's own LUT number, the same on every invoice (last, so existing column positions hold).
    { header: "LUT number", value: () => LUT_NUMBER },
  ];
  // Added in wave 2, always last so the old positions hold: the GST split, the promo audit, and (employer rows) type and channel.
  const cell = (r: AdminInvoiceRow) => gstCsvCells(gstSplit(r));
  const gstTail: CsvColumn<AdminInvoiceRow>[] =
    kind === "intern" && layout === "invoices"
      ? [{ header: "Total GST", value: (r) => cell(r).total }, { header: "GST type", value: (r) => cell(r).type }]
      : [
          { header: "CGST", value: (r) => cell(r).cgst },
          { header: "SGST", value: (r) => cell(r).sgst },
          { header: "IGST", value: (r) => cell(r).igst },
          { header: "Total GST", value: (r) => cell(r).total },
          { header: "GST type", value: (r) => cell(r).type },
        ];
  const audit: CsvColumn<AdminInvoiceRow>[] =
    kind === "college"
      ? []
      : [
          { header: "Code applied", value: (r) => promoCsvCells(promoAuditOfRow(r)).code },
          { header: "Discount %", value: (r) => promoCsvCells(promoAuditOfRow(r)).percent },
          { header: "Net payable", value: (r) => promoCsvCells(promoAuditOfRow(r)).net },
        ];
  const typed: CsvColumn<AdminInvoiceRow>[] =
    kind === "employer"
      ? [
          { header: "Type", value: (r) => r.kind ?? "" },
          { header: "Channel", value: (r) => r.channel ?? "" },
          { header: "Paid state", value: (r) => r.paidState ?? "" },
        ]
      : [];
  const wave2 = [...gstTail, ...audit, ...typed];
  const refunds: CsvColumn<AdminInvoiceRow>[] = [
    { header: "Refunded", value: (r) => rupees(refunded(r)) },
    { header: "Net of refunds", value: (r) => rupees(r.amountMinor - refunded(r)) },
  ];

  if (layout === "orders") {
    return [
      { header: "Order ID", value: (r) => r.orderId },
      { header: `${k.party === "Company" ? "Employer" : k.party} Name`, value: (r) => r.partyName },
      { header: `${k.party === "Company" ? "Employer" : k.party} Email`, value: (r) => r.partyEmail },
      what,
      { header: "Amount", value: (r) => rupees(r.amountMinor) },
      { header: "Currency", value: (r) => r.currency },
      { header: "Status", value: (r) => r.status },
      { header: "Payment Method", value: (r) => r.gateway ?? "" },
      // 18% GST is included in INR amounts; USD (export) carries none.
      { header: "Base Amount (Pre-GST)", value: (r) => rupees(gstBase(r)) },
      { header: "GST Amount (18%)", value: (r) => rupees(gst(r)) },
      { header: "Total (Incl. GST)", value: (r) => rupees(r.amountMinor) },
      { header: "Order Date", value: (r) => day(r.createdAt) },
      { header: "Paid Date", value: (r) => day(r.paidAt) },
      { header: "Invoice number", value: number },
      { header: "Payment ID", value: (r) => r.paymentId },
      { header: "Discount", value: (r) => rupees(r.discountMinor ?? 0) },
      { header: "Promo code", value: (r) => r.promoCode ?? "" },
      ...refunds,
      ...review,
      ...stamps,
      ...wave2,
    ];
  }
  const party = kind === "intern" ? "Intern Name" : k.party;
  return [
    { header: "Invoice Number", value: number },
    { header: party, value: (r) => r.partyName },
    { header: "Email", value: (r) => r.partyEmail },
    ...(kind === "intern" ? [] : [what]),
    { header: "Amount", value: (r) => rupees(r.amountMinor) },
    { header: "GST", value: (r) => rupees(gst(r)) },
    { header: "Discount", value: (r) => rupees(r.discountMinor ?? 0) },
    { header: "Promo Code", value: (r) => r.promoCode ?? "" },
    { header: "Status", value: (r) => r.status },
    { header: "Date", value: (r) => day(r.paidAt ?? r.createdAt) },
    ...(kind === "intern"
      ? [
          { header: "College", value: (r: AdminInvoiceRow) => r.collegeName ?? "" },
          { header: "Paid by", value: (r: AdminInvoiceRow) => (r.paidBy ? PAID_BY_LABEL[r.paidBy] : "") },
        ]
      : []),
    { header: "Order ID", value: (r) => r.orderId },
    { header: "Payment ID", value: (r) => r.paymentId },
    { header: "Gateway", value: (r) => r.gateway ?? "" },
    { header: "Currency", value: (r) => r.currency },
    { header: "Amount before GST", value: (r) => rupees(gstBase(r)) },
    // Intern fees: Rajasthan is 9% + 9%, any other state 18% IGST (the state frozen at checkout); the parts add up to GST.
    ...(kind === "intern"
      ? [
          { header: "CGST", value: (r: AdminInvoiceRow) => rupees(gstSplit(r).cgstMinor) },
          { header: "SGST", value: (r: AdminInvoiceRow) => rupees(gstSplit(r).sgstMinor) },
          { header: "IGST", value: (r: AdminInvoiceRow) => rupees(gstSplit(r).igstMinor) },
          { header: "Address missing", value: (r: AdminInvoiceRow) => (addressMissing(r) ? "yes" : "") },
        ]
      : []),
    ...refunds,
    ...(kind === "employer" ? review : []),
    ...stamps,
    ...wave2,
  ];
}
