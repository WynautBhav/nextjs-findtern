import type { Analytics } from "../analytics.ts";
import { gstCsvCells } from "../gst-split.ts";
import { MONEY_SOURCE_LABEL, MONEY_STATUS_LABEL, type MoneyRow, type Receivables } from "../receivables.ts";
import type { Cell, XlsxSheet } from "../../xlsx.ts";
import { hiredCsvColumns } from "./hired.ts";

const major = (minor: number) => Math.round(minor) / 100;

/** The hired CSV's columns as sheet rows: the workbook and the table's CSV can never name or order them differently. */
function hiredRows(list: Analytics["hiredList"]): Cell[][] {
  return [hiredCsvColumns.map((c) => c.header), ...list.map((r) => hiredCsvColumns.map((c) => (c.header === "Amount billed" && r.billed != null ? major(r.billed.minor) : (c.value(r) as Cell))))];
}

const moneyRow = (r: MoneyRow) => ({
  Date: r.date, Source: MONEY_SOURCE_LABEL[r.source], Description: r.description, Candidate: r.candidateName ?? "", Company: r.companyName ?? "",
  Amount: major(r.amountMinor), Status: MONEY_STATUS_LABEL[r.status], College: r.collegeName ?? "", Reference: r.reference ?? "", Currency: r.currency,
  // The GST inside a received row, by its buyer (a dollar row is an export: 0.00); blank for rows not received.
  ...(r.gst ? { CGST: gstCsvCells(r.gst).cgst, SGST: gstCsvCells(r.gst).sgst, IGST: gstCsvCells(r.gst).igst, "Total GST": gstCsvCells(r.gst).total, "GST type": gstCsvCells(r.gst).type } : { CGST: "", SGST: "", IGST: "", "Total GST": "", "GST type": "" }),
});

function moneySheet(name: string, head: (keyof ReturnType<typeof moneyRow>)[], rows: MoneyRow[]): XlsxSheet {
  const money = head.map((h, i) => (h === "Amount" ? i : -1)).filter((i) => i >= 0);
  return { name, moneyCols: money, rows: [head as string[], ...rows.map((r) => head.map((h) => moneyRow(r)[h]))] };
}

/**
 * The Reports workbook: one sheet for each section of the old report (summary, growth, skills, regions, hired interns,
 * cities, top companies, application status, funnel, receivables, payables) and the refunds. Built from the same
 * `Analytics` and `Receivables` the tabs read, for the same period, so a number in the file is the number on screen.
 */
export function reportSheets({
  periodLabel,
  a,
  money,
  cities,
}: {
  periodLabel: string;
  a: Analytics;
  money: Receivables;
  cities: { cities: { label: string; state?: string | null; count: number }[]; withCity: number };
}): XlsxSheet[] {
  const t = a.totals;
  const r = a.rates;
  const inr = (m: number) => major(m);
  return [
    {
      name: "Summary",
      moneyCols: [],
      rows: [
        ["Figure", "Value"],
        ["Period", periodLabel],
        ["Total interns (signed up)", t.signups], ["Active interns (complete profile)", t.activeUsers],
        ["Companies (all)", t.totalCompanies], ["New companies", t.companies],
        ["Active projects", t.activeProjects], ["New projects", t.projects],
        ["Completed hires", t.hires], ["Internship hires", t.internshipHires], ["Full-time hires (PPO included)", t.fullTimeHires], ["of which PPO", t.ppoHires],
        ["Revenue (INR)", inr(t.revenue.inr)], ["Revenue (USD)", inr(t.revenue.usd)], ["Revenue from employers (INR)", inr(t.revenueEmployers.inr)], ["Revenue from employers (USD)", inr(t.revenueEmployers.usd)], ["Revenue from interns (INR)", inr(t.revenueInterns.inr)], ["Revenue from interns (USD)", inr(t.revenueInterns.usd)], ["Revenue from colleges (INR)", inr(t.revenueColleges.inr)],
        ["Success rate (%)", r.successRate], ["Avg hire time (days)", r.avgHireTimeDays ?? ""], ["Interview rate (%)", r.interviewRate], ["App success (%)", r.applicationSuccessRate],
        ["Avg proposals per intern", r.avgAppsPerUser],
      ],
    },
    {
      name: "Platform growth",
      rows: [["Month", "Offers", "Hires", "New interns", "New companies", "Success (%)", "Interview rate (%)"], ...a.trend.map((m) => [m.month, m.proposals, m.hires, m.interns, m.companies, m.successRate, m.interviewRate])],
    },
    { name: "Skills in demand", rows: [["Skill", "Projects asking"], ...a.skillDemand.map((s) => [s.skill, s.count])] },
    { name: "Highest paying skills", moneyCols: [1], rows: [["Skill", "Average monthly offer (INR)", "Offers"], ...a.highestPayingSkills.map((s) => [s.skill, inr(s.avgMonthlyMinor), s.offers])] },
    { name: "Region demand", rows: [["Region", "Projects"], ...a.regionDemand.map((x) => [x.region, x.count])] },
    { name: "Hired interns", moneyCols: [6], rows: hiredRows(a.hiredList) },
    {
      name: "Geographic distribution",
      rows: [["City", "Interns", "Share (%)", "State"], ...cities.cities.map((c) => [c.label, c.count, cities.withCity > 0 ? Math.round((c.count / cities.withCity) * 1000) / 10 : 0, c.state ?? ""])],
    },
    {
      name: "Top companies",
      rows: [
        ["Company", "Projects", "Internship hires", "Full-time hires", "Total hires", "Status", "Offers", "Conversion (%)"],
        ...a.topCompanies.map((c) => [c.name, c.projects, c.internshipHires, c.fullTimeHires, c.hires, c.status === "active" ? "Active" : "Inactive", c.proposals, c.conversion]),
      ],
    },
    { name: "Application status", rows: [["Status", "Offers"], ...a.applicationStatus.map((x) => [x.name, x.value])] },
    { name: "Conversion funnel", rows: [["Step", "Interns", "Share of signups (%)"], ...a.funnel.map((f) => [f.stage, f.value, f.percentage])] },
    moneySheet("Receivables", ["Date", "Source", "Description", "Candidate", "Company", "Amount", "Status", "College", "Reference", "Currency", "CGST", "SGST", "IGST", "Total GST", "GST type"], money.receivables),
    moneySheet("Payables", ["Date", "Candidate", "Reference", "Amount", "Status", "Description", "College", "Currency"], money.payables),
    {
      name: "Refunds",
      moneyCols: [2, 4],
      rows: [
        ["Date", "Company", "Refunded", "Currency", "GST inside (INR)", "Credit note", "Reference"],
        ...money.refunds.map((x) => [x.date, x.companyName ?? "", major(x.amountMinor), x.currency, major(x.gstInrMinor), x.creditNote ?? (x.creditNoteNeeded ? "Credit note needed" : ""), x.reference ?? ""]),
      ],
    },
  ];
}
