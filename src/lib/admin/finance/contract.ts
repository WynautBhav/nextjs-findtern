import type { Money } from "../billing/currency.ts";

/**
 * The Finance area's shared contract (owner spec, 1 Dec 2026): five sections, their views, the URL filter params and
 * the old-URL map. Every loader, page, redirect and dashboard link reads these names, so a card's link and the list it
 * opens cannot drift. Pure: no DB, no React.
 *
 * Money rules: candidates/interns are ₹ only (a dollar-sourced amount is shown in ₹ at INR_PER_USD, lib/currency.ts);
 * employers keep ₹ and $ apart and a combined total uses `consolidateInr` (lib/admin/billing/currency.ts, ₹100 = $1).
 */

export const FINANCE_BASE = "/admin/finance";

export const SECTIONS = ["overview", "candidates", "employers", "colleges", "invoices"] as const;
export type FinanceSection = (typeof SECTIONS)[number];

export const SECTION_PATH: Record<FinanceSection, string> = {
  overview: FINANCE_BASE,
  candidates: `${FINANCE_BASE}/intern`,
  employers: `${FINANCE_BASE}/employers`,
  colleges: `${FINANCE_BASE}/colleges`,
  invoices: `${FINANCE_BASE}/invoices`,
};

export const SECTION_LABEL: Record<FinanceSection, string> = {
  overview: "Finance overview",
  candidates: "Intern",
  employers: "Employers",
  colleges: "College",
  invoices: "Invoices & billing",
};

/** `?view=` per section; the first is the default. */
export const VIEWS = {
  candidates: ["fees", "payouts", "bonuses", "guarantee", "refunds"],
  // Every `?view=` that opens a page. The tab bar is EMPLOYER_TABS (owner, 4 Dec 2026); payments, surplus and companies left it
  // but still open from older links (overview cards, dashboard queues, emails). `payments` stays the default view.
  employers: ["invoices", "promo", "stipend", "payroll", "refunds", "pro", "conversion", "payments", "surplus", "companies"],
  colleges: ["orders", "bonuses", "requests"],
  // `all` is the notebook list of every issued invoice (owner, 5 Dec 2026); payment advice keeps its own view.
  invoices: ["all", "manual", "credit-notes", "advice"],
} as const satisfies Record<Exclude<FinanceSection, "overview">, readonly string[]>;
export type FinanceView<S extends keyof typeof VIEWS> = (typeof VIEWS)[S][number];

/** Billing › College's three tabs (owner notebook, 5 Dec 2026); the view keys stay, so older links still open them. */
export const COLLEGE_TAB_LABEL: Record<string, string> = { orders: "Invoices", bonuses: "College Bonus", requests: "College Bonus Withdrawals" };

export const VIEW_LABEL: Record<string, string> = {
  fees: "Activation fees",
  payouts: "Stipend payouts",
  bonuses: "Completion bonuses",
  guarantee: "Guarantee refunds",
  refunds: "Refunds",
  payments: "Hiring payments",
  surplus: "Timesheet surplus",
  pro: "Findtern Pro",
  companies: "By company",
  stipend: "Stipend",
  invoices: "Invoices",
  promo: "Promo codes",
  payroll: "Payroll",
  conversion: "Full-time conversion",
  orders: "Seat orders",
  requests: "Rollover & withdrawals",
  all: "Invoices",
  advice: "Payment advice",
  manual: "Manual invoices",
  "credit-notes": "Credit notes",
};

/**
 * Filter params (one pill row per view). Values are the URL values; labels are what the pill says.
 * `currency` never appears on a candidate view.
 */
export const FILTERS = {
  route: { full: "Full fee", promo: "Promo code", college: "College code" }, // candidate activation fees
  channel: { drive: "Drive", normal: "Normal", mixed: "Mixed" },
  currency: { INR: "INR", USD: "USD" }, // employer views only
  type: { internship: "Internship", fulltime: "Full-time" },
  status: { pending: "Pending", due: "Due now", completed: "Completed" }, // "due": a pending row whose date has come (guarantee refunds)
  doc: { invoice: "Tax invoice", manual: "Manual invoice", "credit-note": "Credit note", advice: "Payment advice", voucher: "College voucher" },
} as const;
export type FilterKey = keyof typeof FILTERS;

/**
 * Billing & payments › Intern (owner sketches, 2 Dec 2026): seven tabs, each its own page. The section key stays
 * `candidates`, so every older link (overview cards, palette, dashboard queues) keeps one name for it.
 */
export const INTERN_TABS = ["dashboard", "invoices", "promo", "stipend", "refund", "payroll", "bonus"] as const;
export type InternTab = (typeof INTERN_TABS)[number];
export const INTERN_TAB_LABEL: Record<InternTab, string> = {
  dashboard: "Dashboard",
  invoices: "Invoices",
  promo: "Promo codes",
  stipend: "Stipend",
  refund: "Refund",
  payroll: "Payroll",
  bonus: "Completion bonus",
};
/** Intern pages that left the tab bar (owner spec, 3 Dec 2026) but stay one click away from the Dashboard. */
export const INTERN_EXTRA_PAGES = { reports: "Reports" } as const;
export type InternPage = InternTab | keyof typeof INTERN_EXTRA_PAGES;
export const internTabPath = (tab: InternPage) => (tab === "dashboard" ? SECTION_PATH.candidates : `${SECTION_PATH.candidates}/${tab}`);
/** The tab that lists one kind of payment to candidates (the old Payments to candidates `?type=`). */
export const PAYMENT_TYPE_TAB: Record<PaymentType, InternTab> = { stipend: "stipend", bonus: "bonus", refund: "refund", payroll: "payroll" };

/**
 * Billing & payments › Employers (owner sketches, 4 Dec 2026): the Dashboard (the money tree) is the section's landing
 * page; the five views stay as they were (`?view=`), after it.
 */
export const EMPLOYER_PAGES = { dashboard: { label: "Dashboard", href: SECTION_PATH.employers } } as const;
export const employerLeadTabs = () => Object.entries(EMPLOYER_PAGES).map(([key, p]) => ({ key, label: p.label, href: p.href }));

/** Billing & payments › Employers tab bar (owner, 4 Dec 2026), after Dashboard: exactly these, in this order. */
export const EMPLOYER_TABS = ["invoices", "promo", "stipend", "payroll", "refunds", "pro", "conversion"] as const satisfies readonly (typeof VIEWS.employers)[number][];
/** The whole bar, Dashboard first: every Employers page draws its tabs from this one list. */
export const employerTabItems = () => [...employerLeadTabs(), ...EMPLOYER_TABS.map((v) => ({ key: v as string, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))];

/** Payments to candidates: `?type=` values (the strip's figures), each the kind of money paid out. */
export const PAYMENT_TYPES = { stipend: "Stipends", bonus: "Completion bonuses", refund: "Refunds", payroll: "Payroll paid" } as const;
export type PaymentType = keyof typeof PAYMENT_TYPES;

/** An older candidate `view` → the Intern tab that now shows it (and the payment type it filters to). */
const CANDIDATE_VIEW_TAB: Record<string, { tab: InternPage }> = {
  fees: { tab: "invoices" },
  payouts: { tab: "stipend" },
  bonuses: { tab: "bonus" },
  refunds: { tab: "refund" },
  guarantee: { tab: "refund" }, // the Guaranteed internship page was folded into Refunds (owner, 3 Dec 2026)
};

/** A link into a section, filters included. Unknown keys are dropped; empty values are dropped. */
export function financeHref(section: FinanceSection, params: Partial<Record<"view" | FilterKey | "q" | "college" | "company", string>> = {}): string {
  let path = SECTION_PATH[section];
  const rest: Record<string, string | undefined> = { ...params };
  const mapped = section === "candidates" && params.view ? CANDIDATE_VIEW_TAB[params.view] : undefined;
  if (mapped) {
    path = internTabPath(mapped.tab);
    delete rest.view;
  }
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(rest)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** One dashboard figure: what it shows, how it splits, and the exact filtered list it opens. */
export type Metric = {
  key: string;
  label: string;
  /** Minor units in ₹ (combined at ₹100 = $1 when `split` has a dollar part); a plain count when `kind` is "count". */
  value: number;
  kind: "money" | "count";
  /** ₹ and $ parts behind a combined money figure (employer money only). */
  split?: Money;
  /** Rows behind the figure (orders, payouts, students...), with its noun. */
  count?: number;
  noun?: string;
  hint?: string;
  href: string;
};

/** A "needs you" item: a count of things to act on and the list that holds them. */
export type Alert = { key: string; label: string; count: number; amountMinorInr?: number; href: string; tone: "warning" | "neutral" };

export type Segment = { key: string; label: string; value: number; href: string };

export type FinanceOverview = {
  /** Combined money received minus refunds, ₹ (₹100 = $1), with its parts. */
  revenue: Metric;
  bySource: Segment[]; // candidates / employers / colleges, ₹ combined
  employerCurrency: { inr: Metric; usd: Metric };
  gst: { cgstMinor: number; sgstMinor: number; igstMinor: number; href: string };
  cards: Metric[];
  alerts: Alert[];
  monthly: { month: string; inMinor: number; outMinor: number }[]; // ₹ combined, one entry per month for the past year
  asOf: string;
};

/**
 * Old Finance URLs → new ones (308). The query string of the old URL is carried over where the key means the same;
 * `tab` values map to `view`. Kept here so the redirect config and its test read one table.
 */
export const LEGACY_FINANCE_ROUTES: { from: string; tab?: string; to: string }[] = [
  { from: "/admin/billing", to: FINANCE_BASE },
  { from: "/admin/billing", tab: "intern", to: financeHref("candidates") },
  { from: "/admin/billing", tab: "employer", to: financeHref("employers", { view: "payments" }) },
  { from: "/admin/billing", tab: "college", to: financeHref("colleges") },
  { from: "/admin/payouts", to: financeHref("candidates", { view: "payouts" }) },
  { from: "/admin/payouts", tab: "payouts", to: financeHref("candidates", { view: "payouts" }) },
  { from: "/admin/payouts", tab: "bonuses", to: financeHref("candidates", { view: "bonuses" }) },
  { from: "/admin/payouts", tab: "college", to: financeHref("colleges", { view: "requests" }) },
  { from: "/admin/payouts", tab: "dues", to: financeHref("employers", { view: "payments", status: "pending" }) },
  { from: "/admin/orders", to: financeHref("employers", { view: "payments" }) },
  { from: "/admin/subscriptions", to: financeHref("employers", { view: "pro" }) },
  { from: "/admin/intern-invoices", to: financeHref("candidates", { view: "fees" }) },
  { from: "/admin/employer-invoices", to: financeHref("invoices", { doc: "invoice" }) },
  { from: "/admin/invoices", to: financeHref("invoices") },
  { from: "/admin/invoices", tab: "payroll", to: financeHref("invoices", { view: "manual" }) },
  { from: "/admin/transactions", to: financeHref("invoices") },
  { from: "/admin/refunds", to: financeHref("candidates", { view: "refunds" }) },
  { from: "/admin/refunds", tab: "guarantee", to: financeHref("candidates", { view: "guarantee" }) },
  { from: "/admin/refunds", tab: "employer", to: financeHref("employers", { view: "refunds" }) },
];
