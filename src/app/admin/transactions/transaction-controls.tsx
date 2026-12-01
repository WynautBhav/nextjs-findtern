"use client";

import { useId, useRef, useState } from "react";

import { DateRangeForm } from "@/components/admin/date-range-form";
import { FILTER_CONTROL, FILTER_SELECT, FilterField } from "@/components/admin/filter-controls";
import { SortSelect, type SortOption } from "@/components/admin/sort-select";
import { useUrlTableState } from "@/components/admin/use-url-table-state";
import { cn } from "@/lib/utils";

/**
 * The ledger's filter row after the search box, in the old page's order: Company, Sort, dates, Currency, Source,
 * Status. Each control writes its own URL param (the list and the CSV both read the URL), and a control that means
 * nothing on a tab (Source on a single-source tab, Company on intern fees) is not drawn.
 */

type Option = { value: string; label: string };

function SelectFilter({ param, label, allLabel, options }: { param: string; label: string; allLabel: string; options: Option[] }) {
  const id = useId();
  const { searchParams, set } = useUrlTableState();
  const value = searchParams.get(param) ?? "";
  return (
    <FilterField label={label} htmlFor={id} className="max-sm:w-full">
      <select
        id={id}
        value={value}
        onChange={(e) => set(param, e.target.value || null)}
        className={cn(FILTER_SELECT, value ? "bg-[color:var(--admin-bar-tint)] font-medium" : null)}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FilterField>
  );
}

/** Company is typed, not picked: any part of the name matches (as the old filter did). Applies after a pause, like Search. */
function CompanyFilter({ label }: { label: string }) {
  const id = useId();
  const { searchParams, set } = useUrlTableState();
  const urlValue = searchParams.get("company") ?? "";
  const [term, setTerm] = useState(urlValue);
  // Follow an outside change (back button, "Clear") without an effect: adjust during render.
  const [lastUrl, setLastUrl] = useState(urlValue);
  if (urlValue !== lastUrl) {
    setLastUrl(urlValue);
    setTerm(urlValue);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function change(next: string) {
    setTerm(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => set("company", next.trim() || null), 300);
  }
  return (
    <FilterField label={label} htmlFor={id} className="w-full min-w-[10rem] sm:w-48">
      <input
        id={id}
        type="search"
        value={term}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && term) {
            e.preventDefault();
            change("");
          }
        }}
        placeholder="Any name"
        autoComplete="off"
        className={cn(FILTER_CONTROL, "w-full [&::-webkit-search-cancel-button]:hidden")}
      />
    </FilterField>
  );
}

export function TransactionControls({
  params,
  showCompany,
  showCurrency,
  showSource,
  showTypes,
  companyLabel,
  sortOptions,
}: {
  params: Record<string, string>;
  showCompany: boolean;
  showCurrency: boolean;
  showSource: boolean;
  /** Type and Channel are about employer orders: the All and Employer tabs. */
  showTypes: boolean;
  /** "Company" everywhere but the college tab. */
  companyLabel: string;
  sortOptions: SortOption[];
}) {
  return (
    <>
      {showCompany ? <CompanyFilter label={companyLabel} /> : null}
      <SortSelect options={sortOptions} className="max-sm:w-full" />
      <DateRangeForm params={params} />
      {showCurrency ? <SelectFilter param="currency" label="Currency" allLabel="All currencies" options={[{ value: "INR", label: "INR" }, { value: "USD", label: "USD" }]} /> : null}
      {showSource ? (
        <SelectFilter
          param="src"
          label="Source"
          allLabel="All sources"
          options={[
            { value: "employer", label: "Employer" },
            { value: "intern", label: "Intern" },
            { value: "college", label: "College" },
          ]}
        />
      ) : null}
      {showTypes ? (
        <>
          <SelectFilter
            param="type"
            label="Type"
            allLabel="All types"
            options={[
              { value: "internship", label: "Internship" },
              { value: "fulltime", label: "Full-time" },
              { value: "mixed", label: "Mixed" },
              { value: "pro", label: "Pro subscription" },
            ]}
          />
          <SelectFilter
            param="channel"
            label="Channel"
            allLabel="All channels"
            options={[
              { value: "drive", label: "Drive" },
              { value: "normal", label: "Normal" },
              { value: "mixed", label: "Mixed" },
            ]}
          />
        </>
      ) : null}
      <SelectFilter
        param="paid"
        label="Payment"
        allLabel="Paid and pending"
        options={[
          { value: "paid", label: "Paid" },
          { value: "pending", label: "Pending" },
        ]}
      />
      <SelectFilter
        param="status"
        label="Status"
        allLabel="All statuses"
        options={[
          { value: "completed", label: "Completed" },
          { value: "pending", label: "Pending" },
          { value: "failed", label: "Failed" },
        ]}
      />
    </>
  );
}
