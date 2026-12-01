import { IdentityCell } from "@/components/admin/data-table";
import { Pager } from "@/components/admin/pagination";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { SearchForm, SelectField } from "@/components/admin/reports/filter-bar";
import { SimpleTable } from "@/components/admin/reports/simple-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { filterCompanies } from "@/lib/admin/analytics";
import { toPage } from "@/lib/admin/params";
import { formatNumber } from "@/lib/format";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

const PER_PAGE = 10;

/**
 * Top Performing Companies (the old report's table): projects, internship hires, full-time hires (a PPO is a full-time
 * hire, so the two add up to Total Hires) and status. Active means the company has posted a project. Search and a status
 * filter; offers and conversion follow as extra columns.
 */
export default async function TopCompanies({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the top companies" />;
  const status = params.tstatus === "active" || params.tstatus === "inactive" ? params.tstatus : "";
  const q = (params.tq ?? "").trim().slice(0, 80);
  const all = filterCompanies(a.topCompanies, { status, q });
  const page = toPage([], all.length, Math.max(1, Number.parseInt(params.tpage ?? "1", 10) || 1), PER_PAGE);
  const rows = all.slice((page.page - 1) * PER_PAGE, page.page * PER_PAGE);

  return (
    <Panel id="top-companies" className="scroll-mt-4" data-rp="companies-top">
      <PanelHeader
        title="Top performing companies"
        description={`By hires ${windowWord(w)}, then offers sent. Internship hires plus full-time hires (PPO included) are the total.`}
      />
      <div className="border-b border-[color:var(--admin-rule)] px-[var(--admin-pad-panel)] py-3.5">
        <SearchForm
          params={params}
          name="tq"
          label="Search companies"
          placeholder="Search company"
          drop={["tpage", "tstatus"]}
        >
          <SelectField
            name="tstatus"
            label="Status"
            value={status}
            options={[
              { value: "", label: "All status" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
        </SearchForm>
      </div>
      <SimpleTable
        caption="Top performing companies"
        minWidth="lg:min-w-[40rem]"
        maxHeight="max-h-none"
        head={["Company", "Projects", "Internship hires", "Full-time hires", "Total hires", "Status", "Offers", "Conversion"]}
        right={[1, 2, 3, 4, 6, 7]}
        nowrap={[1, 2, 3, 4, 5, 6, 7]}
        rows={rows.map((c) => [
          <IdentityCell key="n" name={c.name} id={c.id} href={`/admin/companies/${c.id}`} size="sm" />,
          formatNumber(c.projects),
          formatNumber(c.internshipHires),
          formatNumber(c.fullTimeHires),
          formatNumber(c.hires),
          <StatusBadge key="s" value={c.status} />,
          formatNumber(c.proposals),
          `${c.conversion}%`,
        ])}
        empty={
          status || q
            ? { title: "No company matches", body: "No company fits this status or name. Clear a filter or search for something else." }
            : { title: "No company activity", body: "No company sent offers or hired between these dates. Choose a wider period to see more." }
        }
      />
      <Pager page={page.page} pages={page.pages} total={all.length} perPage={PER_PAGE} rowsShown={rows.length} params={params} basePath="/admin/reports" noun="companies" pageKey="tpage" />
    </Panel>
  );
}
