import type { Money } from "./currency.ts";

/** Client-safe shapes shared by the Billing page, its records API and the loaders. */
export const BILLING_TABS = ["intern", "employer", "college", "all"] as const;
export type BillingTab = (typeof BILLING_TABS)[number];
export const TAB_LABEL: Record<BillingTab, string> = { intern: "Intern", employer: "Employer", college: "College", all: "All" };
export const parseTab = (v: string | undefined): BillingTab => (BILLING_TABS as readonly string[]).find((t) => t === v) as BillingTab | undefined ?? "intern";

/** Which invoice renderer a record opens: the one the intern, employer or college sees, or the stipend payment advice. */
export type InvoiceKind = "intern" | "employer" | "college" | "payout";
export type InvoiceLink = { kind: InvoiceKind; id: string } | { reason: string };

/** A manually logged stipend, with what the edit form needs. */
export type ManualStipend = { id: string; internId: string; amountMinor: number; currency: "INR" | "USD"; referenceId: string; paymentId: string; paidOn: string; notes: string };

/** One line of any drill-down list (a student, a payment, an order, a seat batch, a payout). */
export type BillingRecord = {
  id: string;
  title: string;
  subtitle: string;
  /** The cohort, source or kind, as a short label. */
  tag: string;
  status: string;
  /** What this line is worth, in its own currency; null when it carries no amount. */
  money: Money | null;
  at: string | null;
  /** Order, payment and reference ids, promo code: searchable, shown small. */
  note: string;
  invoice: InvoiceLink | null;
  manual: ManualStipend | null;
};

export type KpiValue = { kind: "count"; n: number } | { kind: "money"; money: Money };
/** A clickable KPI card: `view` is the drill-down it opens. */
export type Kpi = { label: string; value: KpiValue; hint: string; view: string };
/** One slice / bar of a breakdown: `view` is the filtered list it opens. `weight` sizes the bar (an INR-equivalent for money charts, a count otherwise). */
export type Slice = { key: string; label: string; count: number; money: Money | null; weight: number; view: string };

export type BillingSummary = {
  tab: BillingTab;
  kpis: Kpi[];
  chart: { title: string; caption: string; total: number; unit: "students" | "orders" | "batches" | "receipts"; slices: Slice[] };
  /** Plain-words definitions of what the numbers count, shown under the chart. */
  notes: string[];
  /** The fee the Full paid cohort is measured against (Intern tab), INR minor units. */
  fullFeeInrMinor?: number;
};

export type RecordsPage = { rows: BillingRecord[]; total: number; page: number; pages: number; title: string };
