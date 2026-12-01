import type { CsvColumn } from "../csv.ts";
import { istDayKey } from "../revenue.ts";
import type { Analytics, HireFilter, HireType } from "../analytics.ts";

/** Query keys the Hired interns list owns (type, hire date from / to, search, college) and its page number. */
export const HIRED_KEYS = ["hired", "hiredFrom", "hiredTo", "hq", "hcollege", "hp"];
export const HIRES_PER_PAGE = 10;

export const HIRE_TYPE_LABEL: Record<HireType, string> = { internship: "Internship", "full-time": "Full-time", ppo: "PPO" };
export const HIRE_STATUS_LABEL = { hired: "Hired", completed: "Completed" } as const;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseHireFilter(params: Record<string, string | undefined>): HireFilter {
  const type = params.hired === "internship" || params.hired === "full-time" || params.hired === "ppo" ? params.hired : "";
  return {
    type,
    from: DAY.test(params.hiredFrom ?? "") ? params.hiredFrom! : "",
    to: DAY.test(params.hiredTo ?? "") ? params.hiredTo! : "",
    q: (params.hq ?? "").trim().slice(0, 80),
    college: (params.hcollege ?? "").trim().slice(0, 80),
  };
}

type HireRow = Analytics["hiredList"][number];

/** The table's columns for the CSV, same order and labels; the date is the India-time day the hire was recorded. */
export const hiredCsvColumns: CsvColumn<HireRow>[] = [
  { header: "Intern", value: (r) => r.internName },
  { header: "College", value: (r) => r.collegeName ?? "" },
  { header: "Company", value: (r) => r.companyName },
  { header: "Type", value: (r) => HIRE_TYPE_LABEL[r.type] },
  { header: "Status", value: (r) => HIRE_STATUS_LABEL[r.status] },
  { header: "Hire date", value: (r) => (r.hiredAt ? (istDayKey(new Date(r.hiredAt)) ?? "") : "") },
  // In the hire's own currency (never converted), with the currency beside it.
  { header: "Amount billed", value: (r) => (r.billed == null ? "" : (r.billed.minor / 100).toFixed(2)) },
  { header: "Currency", value: (r) => r.billed?.currency ?? "" },
];
