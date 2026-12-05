import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { AdminPageHeader } from "@/components/admin/panel";
import { SECTION_LABEL, type FinanceSection } from "@/lib/admin/finance/contract";
import { financeCrumbs } from "@/lib/admin/finance/nav";

/**
 * Every Finance screen opens the same way: where you are (breadcrumbs, each one a link back up), the screen's title and
 * its one finding. The five sections are in the sidebar (owner, 5 Dec 2026: no section tabs here).
 */
export function FinanceHeader({
  section,
  view,
  filters,
  subtitle,
  action,
}: {
  section: FinanceSection;
  view?: string;
  filters?: Record<string, string>;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  const crumbs = section === "overview" ? [] : financeCrumbs(section, view, filters);
  return (
    <div className="space-y-4">
      {crumbs.length > 1 ? (
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1 text-sm text-text-subtle">
            {crumbs.map((c, i) => (
              <li key={c.href + i} className="inline-flex items-center gap-1">
                {i > 0 ? <ChevronRight className="size-3.5 shrink-0" aria-hidden /> : null}
                {i === crumbs.length - 1 ? (
                  <span aria-current="page" className="text-foreground">
                    {c.label}
                  </span>
                ) : (
                  <Link href={c.href} className="rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                    {c.label}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <AdminPageHeader title={section === "overview" ? "Finance" : SECTION_LABEL[section]} subtitle={subtitle} action={action} className="!mb-0" />
    </div>
  );
}
