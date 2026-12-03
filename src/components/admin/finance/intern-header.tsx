import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { AdminTabs } from "@/components/admin/admin-tabs";
import { AdminPageHeader } from "@/components/admin/panel";
import { FINANCE_BASE, INTERN_EXTRA_PAGES, INTERN_TAB_LABEL, INTERN_TABS, SECTION_PATH, internTabPath, type InternPage, type InternTab } from "@/lib/admin/finance/contract";

const LINK = "rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * Every Billing & payments › Intern screen opens the same way: Finance › Intern › tab, the tab's title with its one
 * finding, and the seven tabs (owner spec, 3 Dec 2026: Dashboard, Invoices, Promo codes, Stipend, Refund, Payroll, Completion bonus), so each list is one click from the others.
 */
export function InternHeader({ tab, subtitle, action }: { tab: InternPage; subtitle?: string; action?: React.ReactNode }) {
  const label = tab in INTERN_EXTRA_PAGES ? INTERN_EXTRA_PAGES[tab as keyof typeof INTERN_EXTRA_PAGES] : INTERN_TAB_LABEL[tab as InternTab];
  const title = tab === "dashboard" ? "Intern billing" : label;
  return (
    <div className="space-y-4">
      <nav aria-label="Breadcrumb">
        <ol className="flex flex-wrap items-center gap-1 text-sm text-text-subtle">
          <li>
            <Link href={FINANCE_BASE} className={LINK}>
              Finance
            </Link>
          </li>
          <li className="inline-flex items-center gap-1">
            <ChevronRight className="size-3.5 shrink-0" aria-hidden />
            {tab === "dashboard" ? (
              <span aria-current="page" className="text-foreground">Intern</span>
            ) : (
              <Link href={SECTION_PATH.candidates} className={LINK}>
                Intern
              </Link>
            )}
          </li>
          {tab !== "dashboard" ? (
            <li className="inline-flex items-center gap-1">
              <ChevronRight className="size-3.5 shrink-0" aria-hidden />
              <span aria-current="page" className="text-foreground">{label}</span>
            </li>
          ) : null}
        </ol>
      </nav>
      <AdminPageHeader title={title} subtitle={subtitle} action={action} className="!mb-0" />
      <AdminTabs label="Intern billing" active={tab === "guarantee" ? "refund" : tab === "reports" ? "" : tab} items={INTERN_TABS.map((t) => ({ key: t, label: INTERN_TAB_LABEL[t], href: internTabPath(t) }))} />
    </div>
  );
}
