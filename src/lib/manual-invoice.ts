import { gstOf, type RowBuyer } from "./admin/gst-split.ts";
import { SEAT_PRICE_MINOR, seatBatchProblem } from "./college/money.ts";
import { formatMoney } from "./format.ts";
import { placeOfSupply, type GstSplit } from "./gst.ts";
import { GRANT_MAX_DAYS } from "./subscription/grant.ts";
import { invoiceBuyerOf, type BuyerFields, type LiveEmployerBuyer } from "./invoice-buyer.ts";
import { taxInvoiceHtml, type InvoiceSeller } from "./invoice.ts";
import { isRealDay, todayIst } from "./offer.ts";
import { MAX_INVOICE_TOTAL_MINOR, MANUAL_INVOICE_KIND } from "./payroll-invoice.ts";

/**
 * Invoices staff issue by hand, one engine for every kind (owner, 1 Dec 2026). An employer's is an `employer_payments`
 * row (`raw.kind = "manual_invoice"`, `raw.invoiceType`), a college's is a `college_seat_batches` row (the seat flow
 * already is a hand-raised invoice). Pure: `manualInvoiceDraft` checks the input and turns every type into the same
 * lines; the routes and loaders are in manual-invoice-db.ts. Every amount typed is the invoice price, GST included
 * (18% inclusive, like every other price here); the GST split is worked out from the buyer's place of supply.
 */

export const MANUAL_INVOICE_TYPES = [
  "payroll",
  "custom_hiring_fee",
  "bulk_package",
  "instalment",
  "monthly_consolidated",
  "pro_subscription",
  "college_seats",
  "college_bonus_setoff",
  "offline_payment",
] as const;
export type ManualInvoiceType = (typeof MANUAL_INVOICE_TYPES)[number];

export const MANUAL_INVOICE_TYPE_LABEL: Record<ManualInvoiceType, string> = {
  payroll: "Payroll",
  custom_hiring_fee: "Custom hiring fee",
  bulk_package: "Bulk package",
  instalment: "Instalment",
  monthly_consolidated: "Monthly consolidated",
  pro_subscription: "Pro subscription",
  college_seats: "College seats",
  college_bonus_setoff: "College seats with bonus set-off",
  offline_payment: "Offline payment",
};

/** Who an invoice of this type is addressed to. */
export const manualInvoicePartyOf = (type: ManualInvoiceType): "employer" | "college" => (type === "college_seats" || type === "college_bonus_setoff" ? "college" : "employer");

/** The SAC lines carry unless one says otherwise: other employment and labour supply services. College seats keep the SAC the seat invoice already uses. */
export const DEFAULT_SAC = "998519";
export const COLLEGE_SEAT_SAC = "999293";

export const MAX_LINES = 50;
const MAX_QUANTITY = 100_000;
const MAX_UNIT_MINOR = 1_000_000_000;

export type ManualLineInput = { description: string; sac?: string; quantity: number; unitMinor: number };
export type ManualLine = { description: string; detail?: string; sac: string; quantity: number; unitMinor: number; amountMinor: number };

type Common = { currency: "INR" | "USD"; /** YYYY-MM-DD; an offline payment needs none (it is already paid). */ dueOn?: string; note?: string };

export type ManualInvoiceInput = Common &
  (
    | { type: "custom_hiring_fee"; candidates: number; perHireMinor: number }
    | { type: "bulk_package"; hires: number; priceMinor: number }
    | {
        type: "instalment";
        description: string;
        /** What the whole deal costs; each part is a share of it. */
        totalMinor: number;
        partNo: number;
        parts: number;
        /** Exactly one of `percent` (0-100, two decimals) or `amountMinor`. */
        percent?: number;
        amountMinor?: number;
        /** Already invoiced on the other parts of this group (not void). */
        invoicedMinor?: number;
      }
    | { type: "monthly_consolidated"; lines: ManualLineInput[] }
    | { type: "pro_subscription"; annualPriceMinor: number; days: number }
    | { type: "college_seats"; seats: number; /** GST-inclusive price of one seat; the standard seat price when left out. */ unitMinor?: number }
    | { type: "college_bonus_setoff"; seats: number; unitMinor?: number; creditMinor: number }
    | { type: "offline_payment"; lines: ManualLineInput[]; reference: string; receivedOn: string }
  );

export type ManualInvoiceDraft = {
  type: Exclude<ManualInvoiceType, "payroll">;
  currency: "INR" | "USD";
  lines: ManualLine[];
  /** Rolled-over credit taken off (a negative line on the printed invoice). */
  creditMinor: number;
  /** What the buyer pays: the lines less the credit. */
  totalMinor: number;
  dueOn: string;
  note: string;
  /** Pro: the days the employer's access grows by once this is paid. */
  extensionDays?: number;
  instalment?: { partNo: number; parts: number; totalMinor: number; description: string };
  seats?: number;
  /** Offline payment: already received, so created paid. */
  offline?: { reference: string; receivedOn: string };
};

export type DraftResult = { ok: true; draft: ManualInvoiceDraft } | { ok: false; error: string };

const refuse = (error: string): DraftResult => ({ ok: false, error });
const whole = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const money = (minor: number, currency: string) => formatMoney(minor, currency, { zeroLabel: false, decimals: 2 });

/** The price of `days` of a year-long subscription, to the paisa. */
export const proRataMinor = (annualMinor: number, days: number): number => Math.round((annualMinor * days) / 365);

function linesOf(raw: unknown, currency: string): ManualLine[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return "Add at least one line.";
  if (raw.length > MAX_LINES) return `An invoice can hold at most ${MAX_LINES} lines.`;
  const out: ManualLine[] = [];
  for (const l of raw as ManualLineInput[]) {
    const description = typeof l?.description === "string" ? l.description.trim() : "";
    if (!description || description.length > 160) return "Every line needs a description (up to 160 characters).";
    if (!whole(l.quantity, 1, MAX_QUANTITY)) return `Every quantity must be a whole number from 1 to ${MAX_QUANTITY}.`;
    if (!whole(l.unitMinor, 0, MAX_UNIT_MINOR)) return "Every price must be a whole number of paise or cents, zero or more.";
    const sac = l.sac ?? DEFAULT_SAC;
    if (!/^\d{4,8}$/.test(sac)) return "A SAC code is 4 to 8 digits.";
    out.push({ description, ...(l.quantity > 1 ? { detail: `${l.quantity} x ${money(l.unitMinor, currency)}` } : {}), sac, quantity: l.quantity, unitMinor: l.unitMinor, amountMinor: l.quantity * l.unitMinor });
  }
  return out;
}

const one = (description: string, detail: string | undefined, sac: string, quantity: number, unitMinor: number): ManualLine => ({ description, ...(detail ? { detail } : {}), sac, quantity, unitMinor, amountMinor: quantity * unitMinor });

/**
 * Everything an invoice must satisfy before it gets a number. Once issued its lines and amounts never change, so every
 * type is reduced to the same stored shape here. Refuses in words; the `payroll` type has its own flow (payroll-invoice.ts).
 */
export function manualInvoiceDraft(i: ManualInvoiceInput, now: Date = new Date()): DraftResult {
  const type: string = i?.type; // the wire is untyped, so `payroll` and unknown names are refused in words
  if (type === "payroll") return refuse("Payroll invoices are issued from the placement (Payroll invoice).");
  if (!MANUAL_INVOICE_TYPES.includes(type as ManualInvoiceType)) return refuse("Choose an invoice type.");
  if (i.currency !== "INR" && i.currency !== "USD") return refuse("The currency is INR or USD.");
  const { currency } = i;
  if (manualInvoicePartyOf(type as ManualInvoiceType) === "college" && currency !== "INR") return refuse("A college is invoiced in rupees (INR).");
  const note = typeof i.note === "string" ? i.note.trim() : "";
  if (note.length > 500) return refuse("Keep the note under 500 characters.");

  let lines: ManualLine[];
  let creditMinor = 0;
  const extra: Partial<ManualInvoiceDraft> = {};
  switch (i.type) {
    case "custom_hiring_fee": {
      if (!whole(i.candidates, 1, 1000)) return refuse("Candidates must be a whole number from 1 to 1000.");
      if (!whole(i.perHireMinor, 1, MAX_UNIT_MINOR)) return refuse("The fee per hire must be above zero.");
      lines = [one("Hiring fee (agreed rate)", undefined, DEFAULT_SAC, i.candidates, i.perHireMinor)];
      if (i.candidates > 1) lines[0].detail = `${i.candidates} x ${money(i.perHireMinor, currency)}`;
      break;
    }
    case "bulk_package": {
      if (!whole(i.hires, 1, 1000)) return refuse("Hires must be a whole number from 1 to 1000.");
      if (!whole(i.priceMinor, 1, MAX_UNIT_MINOR)) return refuse("The package price must be above zero.");
      lines = [one(`Hiring package: ${i.hires} hires`, undefined, DEFAULT_SAC, 1, i.priceMinor)];
      break;
    }
    case "instalment": {
      const description = typeof i.description === "string" ? i.description.trim() : "";
      if (!description || description.length > 120) return refuse("Describe what the instalments are for (up to 120 characters).");
      if (!whole(i.totalMinor, 1, MAX_INVOICE_TOTAL_MINOR)) return refuse("The deal total must be above zero.");
      if (!whole(i.parts, 2, 12)) return refuse("An instalment plan has 2 to 12 parts.");
      if (!whole(i.partNo, 1, i.parts)) return refuse("The part number must be between 1 and the number of parts.");
      if ((i.percent === undefined) === (i.amountMinor === undefined)) return refuse("Give either a percent or an amount for this part, not both.");
      let amount: number;
      if (i.percent !== undefined) {
        if (typeof i.percent !== "number" || !(i.percent > 0 && i.percent <= 100)) return refuse("The percent must be above 0 and at most 100.");
        amount = Math.round((i.totalMinor * Math.round(i.percent * 100)) / 10_000);
      } else {
        if (!whole(i.amountMinor, 1, i.totalMinor)) return refuse("The amount must be above zero and not more than the deal total.");
        amount = i.amountMinor;
      }
      const before = i.invoicedMinor ?? 0;
      if (!whole(before, 0, MAX_INVOICE_TOTAL_MINOR)) return refuse("The already-invoiced amount is not valid.");
      if (before + amount > i.totalMinor) return refuse("The instalments would add up to more than the total.");
      if (amount < 1) return refuse("This part rounds to nothing.");
      const share = i.percent !== undefined ? `${i.percent}%` : `${money(amount, currency)} of ${money(i.totalMinor, currency)}`;
      lines = [one(`${description} - instalment ${i.partNo} of ${i.parts}`, share, DEFAULT_SAC, 1, amount)];
      extra.instalment = { partNo: i.partNo, parts: i.parts, totalMinor: i.totalMinor, description };
      break;
    }
    case "monthly_consolidated": {
      const l = linesOf(i.lines, currency);
      if (typeof l === "string") return refuse(l);
      if (l.length < 2) return refuse("A consolidated invoice needs at least two lines.");
      lines = l;
      break;
    }
    case "pro_subscription": {
      if (!whole(i.days, 1, GRANT_MAX_DAYS)) return refuse(`Days must be a whole number from 1 to ${GRANT_MAX_DAYS}.`);
      if (!whole(i.annualPriceMinor, 1, MAX_UNIT_MINOR)) return refuse("The yearly price must be above zero.");
      const amount = proRataMinor(i.annualPriceMinor, i.days);
      if (amount < 1) return refuse("That price for so few days rounds to nothing.");
      lines = [one(`Findtern Pro subscription, ${i.days} days`, `${money(i.annualPriceMinor, currency)} a year, pro-rated`, DEFAULT_SAC, 1, amount)];
      extra.extensionDays = i.days;
      break;
    }
    case "college_seats":
    case "college_bonus_setoff": {
      const seatsProblem = seatBatchProblem(i.seats);
      if (seatsProblem) return refuse(seatsProblem);
      const unit = i.unitMinor ?? SEAT_PRICE_MINOR;
      if (!whole(unit, 1, MAX_UNIT_MINOR)) return refuse("The price per seat must be above zero.");
      lines = [one(`Findtern college seats (${i.seats})`, i.seats > 1 ? `${i.seats} x ${money(unit, currency)}` : undefined, COLLEGE_SEAT_SAC, i.seats, unit)];
      extra.seats = i.seats;
      if (i.type === "college_bonus_setoff") {
        const gross = i.seats * unit;
        if (!whole(i.creditMinor, 1, gross - 1)) return refuse("The bonus credit must be above zero and leave something to pay.");
        creditMinor = i.creditMinor;
      }
      break;
    }
    case "offline_payment": {
      const l = linesOf(i.lines, currency);
      if (typeof l === "string") return refuse(l);
      const reference = typeof i.reference === "string" ? i.reference.trim() : "";
      if (reference.length < 3 || reference.length > 120) return refuse("Enter the bank or wire reference (3 to 120 characters).");
      if (typeof i.receivedOn !== "string" || !isRealDay(i.receivedOn)) return refuse("The received date is not a real day.");
      if (i.receivedOn > todayIst(now)) return refuse("The received date is in the future.");
      lines = l;
      extra.offline = { reference, receivedOn: i.receivedOn };
      break;
    }
  }

  const gross = lines.reduce((sum, l) => sum + l.amountMinor, 0);
  const totalMinor = gross - creditMinor;
  if (totalMinor <= 0) return refuse("The total must be above zero.");
  if (gross > MAX_INVOICE_TOTAL_MINOR) return refuse("The total is too large for one invoice.");
  const dueOn = i.type === "offline_payment" ? i.receivedOn : i.dueOn;
  if (typeof dueOn !== "string" || !isRealDay(dueOn)) return refuse("The due date is not valid.");
  return { ok: true, draft: { type: i.type, currency, lines, creditMinor, totalMinor, dueOn, note, ...extra } };
}

/** The GST in a GST-inclusive total, by the buyer's own (frozen) place of supply; USD is an export, no GST. Stored in `raw.gst` at issue. */
export const frozenGst = (totalMinor: number, currency: string, buyer: RowBuyer | null | undefined): GstSplit => gstOf(totalMinor, currency, buyer);

export type ManualInvoiceView = {
  invoiceNo: string;
  issuedOn: Date;
  currency: string;
  lines: { description: string; detail?: string | null; sac: string; amountMinor: number }[];
  creditMinor: number;
  creditLabel?: string;
  totalMinor: number;
  buyer: BuyerFields;
  seller: InvoiceSeller;
  /** The bank or wire reference once paid; null while it is due. */
  wireReference: string | null;
};

/** The printable invoice. The tax-invoice template does the GST rows, the credit rows and the export note. */
export function manualInvoiceHtml(v: ManualInvoiceView): string {
  const buyer = v.buyer;
  return taxInvoiceHtml({
    invoiceNo: v.invoiceNo,
    date: v.issuedOn,
    orderId: v.invoiceNo,
    paymentId: v.wireReference ?? "Awaiting payment",
    currency: v.currency,
    amountMinor: v.totalMinor,
    description: v.lines[0]?.description ?? "Invoice",
    seller: v.seller,
    buyer: { ...buyer, place: placeOfSupply({ currency: v.currency, country: buyer.country, gstin: buyer.gstin, pincode: buyer.pincode, state: buyer.state }) },
    lines: v.lines.map((l) => ({ label: l.description, detail: l.detail, amountMinor: l.amountMinor, sac: l.sac })),
    credits: v.creditMinor > 0 ? [{ label: v.creditLabel ?? "Bonus credit set off", minor: v.creditMinor }] : [],
  });
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const text = (v: unknown) => (typeof v === "string" ? v : "");

/** What a stored employer manual invoice looks like printed, or null while it has no number. Reads the frozen buyer, never the live profile when one was frozen. */
export function manualInvoiceView(
  row: { invoiceNumber: string | null; status: string; createdAt: Date | null; paidAt: Date | null; amountMinor: number; currency: string; raw: unknown },
  ctx: { seller: InvoiceSeller; liveBuyer?: LiveEmployerBuyer | null },
): ManualInvoiceView | null {
  const r = obj(row.raw);
  if (!row.invoiceNumber || r.kind !== MANUAL_INVOICE_KIND || !Array.isArray(r.lines)) return null;
  const issued = text(r.issuedAt) ? new Date(text(r.issuedAt)) : null;
  return {
    invoiceNo: row.invoiceNumber,
    issuedOn: issued && !Number.isNaN(issued.getTime()) ? issued : (row.createdAt ?? new Date(0)),
    currency: row.currency,
    lines: r.lines.map((l) => {
      const line = obj(l);
      return { description: text(line.description) || text(line.label), detail: text(line.detail) || null, sac: text(line.sac) || DEFAULT_SAC, amountMinor: Number(line.amountMinor) || 0 };
    }),
    creditMinor: Number(r.creditMinor) || 0,
    totalMinor: row.amountMinor,
    buyer: invoiceBuyerOf(row.raw, ctx.liveBuyer),
    seller: ctx.seller,
    wireReference: row.status === "paid" ? text(r.wireReference) || null : null,
  };
}
