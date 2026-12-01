import { Download } from "lucide-react";

import { IdentityCell } from "@/components/admin/data-table";
import { FILTER_BUTTON } from "@/components/admin/filter-controls";
import { Pager } from "@/components/admin/pagination";
import { Panel, PanelHeader } from "@/components/admin/panel";
import { DateRangeForm } from "@/components/admin/report-range";
import { SearchForm, SelectField } from "@/components/admin/reports/filter-bar";
import { SimpleTable } from "@/components/admin/reports/simple-table";
import { StatusBadge } from "@/components/admin/status-badge";
import { filterHires } from "@/lib/admin/analytics";
import { HIRE_STATUS_LABEL, HIRE_TYPE_LABEL, HIRED_KEYS, HIRES_PER_PAGE, parseHireFilter } from "@/lib/admin/reports/hired";
import { toPage } from "@/lib/admin/params";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";

import { analyticsOrNull, AnalyticsError } from "../analytics-section";
import type { TabProps } from "../types";

const TYPE_OPTIONS = [
  { value: "", label: "All types" },
  { value: "internship", label: "Internship" },
  { value: "full-time", label: "Full-time (with PPO)" },
  { value: "ppo", label: "PPO only" },
];

/**
 * Hired Interns (the old report's table): every hire dated in the period, newest first, with its college, company, type
 * (a PPO is a full-time job after an internship), status and what the company was billed. Search, hire dates, type and
 * college, ten a page, and a CSV of the same filter.
 */
export default async function HiredInterns({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the hired interns" />;
  const f = parseHireFilter(params);
  const all = filterHires(a.hiredList, f);
  const page = toPage([], all.length, Math.max(1, Number.parseInt(params.hp ?? "1", 10) || 1), HIRES_PER_PAGE);
  const rows = all.slice((page.page - 1) * HIRES_PER_PAGE, page.page * HIRES_PER_PAGE);
  const colleges = [...new Map(a.hiredList.filter((h) => h.collegeId).map((h) => [h.collegeId!, h.collegeName!])).entries()].sort((x, y) => x[1].localeCompare(y[1]));
  const filtered = Boolean(f.type || f.from || f.to || f.q || f.college);
  const csv = `/api/admin/reports/hired?${new URLSearchParams(Object.entries(params).filter(([k, v]) => v && ["tab", "range", "period", "from", "to", ...HIRED_KEYS.filter((x) => x !== "hp")].includes(k))).toString()}`;

  return (
    <Panel id="hired-interns" className="scroll-mt-4" data-rp="interns-hired">
      <PanelHeader
        title={`Hired interns (${formatNumber(all.length)})`}
        description="Every hire in the period: internship, full-time or PPO, newest first. Amount billed is what the company was charged for the hire."
        action={
          <a href={csv} className={FILTER_BUTTON}>
            <Download className="size-4" aria-hidden />
            Export CSV
          </a>
        }
      />
      <div className="flex flex-wrap items-end gap-x-3 gap-y-3 border-b border-[color:var(--admin-rule)] px-[var(--admin-pad-panel)] py-3.5">
        <SearchForm params={params} name="hq" label="Search hires" placeholder="Intern, company or college" drop={["hp", "hired", "hcollege"]}>
          <SelectField name="hired" label="Type" value={f.type} options={TYPE_OPTIONS} />
          <SelectField name="hcollege" label="College" value={f.college} options={[{ value: "", label: "All colleges" }, ...colleges.map(([id, name]) => ({ value: id, label: name }))]} />
        </SearchForm>
        <DateRangeForm params={params} fromKey="hiredFrom" toKey="hiredTo" fromLabel="From" toLabel="To" drop={["hp"]} />
      </div>
      <SimpleTable
        caption="Hired interns"
        minWidth="lg:min-w-[48rem]"
        maxHeight="max-h-none"
        head={["Intern", "College", "Company", "Type", "Status", "Hire date", "Amount billed"]}
        right={[6]}
        nowrap={[3, 4, 5, 6]}
        rows={rows.map((h) => [
          <IdentityCell key="n" name={h.internName} id={h.internId} href={`/admin/interns/${h.internId}`} size="sm" />,
          h.collegeName ?? "-",
          h.companyName,
          HIRE_TYPE_LABEL[h.type],
          <StatusBadge key="s" value={h.status === "completed" ? "completed" : "hired"} label={HIRE_STATUS_LABEL[h.status]} />,
          h.hiredAt ? formatDate(h.hiredAt) : "-",
          h.billed == null ? "Not on file" : formatMoney(h.billed.minor, h.billed.currency === "USD" ? "USD" : "INR", { zeroLabel: false }),
        ])}
        empty={filtered ? { title: "No hire matches", body: "No hire fits these filters. Clear a filter to see them all." } : { title: "No hires in this period", body: "No hire was recorded between these dates. Choose a wider period to see more." }}
      />
      <Pager page={page.page} pages={page.pages} total={all.length} perPage={HIRES_PER_PAGE} rowsShown={rows.length} params={params} basePath="/admin/reports" noun="hires" pageKey="hp" />
    </Panel>
  );
}
