import { COLLEGE_TAB_LABEL, FILTERS, FINANCE_BASE, SECTION_LABEL, SECTION_PATH, VIEW_LABEL, financeHref, type FilterKey, type FinanceSection } from "./contract.ts";
import type { QueueCounts } from "../queue-counts.ts";

/** The sidebar's "Billing & payments" group, in order (owner, 2 Dec 2026: Promo codes and Reports live inside Intern). `badge` names the section whose queue count (financeBadges) shows on it. */
export type FinanceNavItem = { label: string; href: string; badge?: "candidates" | "employers" | "colleges" };
export const FINANCE_NAV: readonly FinanceNavItem[] = [
  { label: SECTION_LABEL.overview, href: SECTION_PATH.overview },
  { label: SECTION_LABEL.candidates, href: SECTION_PATH.candidates, badge: "candidates" },
  { label: SECTION_LABEL.employers, href: SECTION_PATH.employers, badge: "employers" },
  { label: SECTION_LABEL.colleges, href: SECTION_PATH.colleges, badge: "colleges" },
  { label: SECTION_LABEL.invoices, href: SECTION_PATH.invoices },
];

export type FinanceBadge = { count: number; note: string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Section badges from the existing queue counts. Only queues that are a positive number count: null (query failed or not
 * asked for) and 0 show nothing, never a 0. A section with nothing waiting has no entry.
 */
export function financeBadges(c: Partial<QueueCounts>): Partial<Record<NonNullable<FinanceNavItem["badge"]>, FinanceBadge>> {
  const part = (n: number | null | undefined, text: (n: number) => string): [number, string][] => (n && n > 0 ? [[n, text(n)]] : []);
  const groups = {
    candidates: part(c.payouts, (n) => plural(n, "stipend payout due", "stipend payouts due")),
    employers: [
      ...part(c.surplus, (n) => plural(n, "timesheet surplus to decide", "timesheet surpluses to decide")),
      ...part(c.proRenewals, (n) => plural(n, "Pro renewal due", "Pro renewals due")),
    ],
    colleges: part(c.collegePayouts, (n) => plural(n, "withdrawal to pay", "withdrawals to pay")),
  };
  const out: ReturnType<typeof financeBadges> = {};
  for (const [k, parts] of Object.entries(groups) as [keyof typeof groups, [number, string][]][]) {
    if (parts.length) out[k] = { count: parts.reduce((s, [n]) => s + n, 0), note: parts.map(([, t]) => t).join(", ") };
  }
  return out;
}

export type Crumb = { label: string; href: string };

/**
 * Finance > Section > View > filter pills, each linking to the list as filtered so far. Unknown filter values are
 * dropped, and a candidate list never shows a currency (candidates are ₹ only).
 */
export function financeCrumbs(section: FinanceSection, view?: string, filters: Partial<Record<FilterKey, string>> = {}): Crumb[] {
  const crumbs: Crumb[] = [{ label: "Finance", href: FINANCE_BASE }];
  if (section === "overview") return crumbs;
  crumbs.push({ label: SECTION_LABEL[section], href: SECTION_PATH[section] });
  const params: Partial<Record<"view" | FilterKey, string>> = {};
  const viewLabel = view ? ((section === "colleges" ? COLLEGE_TAB_LABEL[view] : undefined) ?? VIEW_LABEL[view]) : undefined;
  if (view && viewLabel) {
    params.view = view;
    crumbs.push({ label: viewLabel, href: financeHref(section, params) });
  }
  for (const key of Object.keys(FILTERS) as FilterKey[]) {
    const value = filters[key];
    const label = value ? (FILTERS[key] as Record<string, string>)[value] : undefined;
    if (!label || (key === "currency" && section === "candidates")) continue;
    params[key] = value;
    crumbs.push({ label, href: financeHref(section, params) });
  }
  return crumbs;
}
