import { NextResponse } from "next/server";

import { csvFilename, csvResponse, toCsv, type CsvColumn } from "@/lib/admin/csv";
import { recordAdminAudit } from "@/lib/admin/audit";
import { flattenParams } from "@/lib/admin/params";
import { allows, EXPORT_PERMISSIONS } from "@/lib/admin/permissions";
import {
  DUE_FILTERS,
  DUE_SORTS,
  dueHeatView,
  filterDues,
  heatDues,
  loadCollegePayouts,
  loadPayoutsWithHeat,
  loadPlacementDues,
  PAYOUT_LIST_SORTS,
  payoutSourceLabel,
  type DueFilter,
  type DueSort,
  type HeatedDueRow,
  type HeatedPayoutRow,
  type PayoutListSort,
} from "@/lib/admin/payout-list";
import { COLLEGE_PAYOUT_STATUS_FILTERS, collegePayoutStatusLabel, filterCollegePayouts, type CollegePayoutRow } from "@/lib/admin/college-payouts";
import { heatCsv, parseHeatBand } from "@/lib/admin/payout-heat";
import { payoutKindLabel } from "@/lib/admin/payout-kind";
import { todayIst } from "@/lib/timesheet-days";
import { getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";

/**
 * CSV of the /admin/payouts lists, with exactly the filters on screen.
 *
 * `view=payouts` (default) is the disbursements ledger, with the company
 * name rather than its id in the Employer column (ADM-09); `view=dues` is
 * the employer-dues table, one row per hired placement (ADM-01);
 * `view=college` is the college payouts (withdrawal requests).
 *
 * A read, so no CSRF: it works as a plain download link. The session and
 * the role's export permission are checked here.
 */
const MAX_ROWS = 10_000;

const money = (minor: number) => (minor / 100).toFixed(2);
const day = (d: Date | string | null | undefined) => {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? "" : todayIst(t); // the IST calendar day
};

export async function GET(req: Request) {
  // Live role (not the login cookie): a demoted admin loses exports at once.
  const session = await getSession();
  if (!session || session.role !== "admin") return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!allows(session.permissions, EXPORT_PERMISSIONS.payouts ?? null)) {
    return new NextResponse("Your role doesn't include this export. Ask a super admin for access.", { status: 403 });
  }

  const url = new URL(req.url);
  const params = flattenParams(Object.fromEntries(url.searchParams.entries()));

  if (params.view === "dues") {
    const filter = (DUE_FILTERS as readonly string[]).includes(params.due ?? "") ? (params.due as DueFilter) : "all";
    const sort = (DUE_SORTS as readonly string[]).includes(params.sort ?? "") ? (params.sort as DueSort) : "heat";
    const dir = params.sort ? (params.dir === "asc" ? "asc" : "desc") : "desc";
    const rows = dueHeatView(await heatDues(filterDues(await loadPlacementDues(), filter, params.q ?? "")), parseHeatBand(params.heat), sort, dir);
    const columns: CsvColumn<HeatedDueRow>[] = [
      { header: "Intern", value: (r) => r.internName },
      { header: "Employer", value: (r) => r.companyName },
      { header: "Project", value: (r) => r.projectName },
      { header: "Start date", value: (r) => r.startDate ?? "" },
      { header: "Months paid", value: (r) => r.paidMonths },
      { header: "Months total", value: (r) => r.months },
      { header: "Months remaining", value: (r) => r.remainingMonths },
      { header: "Currency", value: (r) => r.employer?.currency ?? "" },
      { header: "Monthly stipend (INR)", value: (r) => money(r.monthlyShareMinor) },
      { header: "Total stipend (INR)", value: (r) => money(r.totalShareMinor) },
      { header: "Paid (INR)", value: (r) => money(r.paidMinor) },
      { header: "Due (INR)", value: (r) => money(r.remainingMinor) },
      { header: "Next payment", value: (r) => r.nextDate ?? "" },
      { header: "Payout pending", value: (r) => (r.pending ? "yes" : "no") },
      { header: "Employer months paid", value: (r) => r.employer?.paidMonths ?? "" },
      { header: "Employer due (INR)", value: (r) => (r.employer ? money(r.employer.dueInrMinor) : "") },
      { header: "Heat", value: (r) => heatCsv(r.heat) },
    ];
    // Fail closed: no audit row, no file.
    try {
      await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.payouts", targetType: "payout", meta: { view: "dues", rows: rows.length, filters: params } }, { strict: true });
    } catch (err) {
      console.error("[admin/payouts/export] audit insert failed", err);
      return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
    }

    return csvResponse(toCsv(rows, columns), csvFilename("employer-dues"));
  }

  if (params.view === "college") {
    const status = (COLLEGE_PAYOUT_STATUS_FILTERS as readonly string[]).includes(params.status ?? "") ? params.status : undefined;
    const rows = filterCollegePayouts(await loadCollegePayouts(), { q: params.q, status });
    const columns: CsvColumn<CollegePayoutRow>[] = [
      { header: "College", value: (r) => r.collegeName },
      { header: "Amount (INR)", value: (r) => money(r.amountMinor) },
      { header: "Status", value: (r) => collegePayoutStatusLabel(r.status) },
      { header: "Reference", value: (r) => r.referenceId ?? "" },
      { header: "Paid at", value: (r) => day(r.paidAt) },
      { header: "Created at", value: (r) => day(r.createdAt) },
      { header: "Note", value: (r) => r.notes ?? "" },
    ];
    // Fail closed: no audit row, no file.
    try {
      await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.payouts", targetType: "payout", meta: { view: "college", rows: rows.length, filters: params } }, { strict: true });
    } catch (err) {
      console.error("[admin/payouts/export] audit insert failed", err);
      return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
    }
    return csvResponse(toCsv(rows, columns), csvFilename("college-payouts"));
  }

  const sort = (PAYOUT_LIST_SORTS as readonly string[]).includes(params.sort ?? "") ? (params.sort as PayoutListSort) : "heat";
  const { rows } = await loadPayoutsWithHeat(params, { offset: 0, limit: MAX_ROWS + 1, sort, dir: params.sort && params.dir === "asc" ? "asc" : "desc" });
  if (rows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `More than ${MAX_ROWS} payouts match. Narrow the filters (dates, status) and export again.` },
      { status: 413 },
    );
  }
  const columns: CsvColumn<HeatedPayoutRow>[] = [
    { header: "Intern", value: (r) => r.internName },
    { header: "Email", value: (r) => r.internEmail ?? "" },
    { header: "Employer", value: (r) => r.companyName ?? "" },
    { header: "Project", value: (r) => r.projectName ?? "" },
    { header: "Kind", value: (r) => payoutKindLabel(r.kind) },
    { header: "Source", value: (r) => payoutSourceLabel(r.source) },
    { header: "Amount", value: (r) => money(r.amountMinor) },
    { header: "Currency", value: (r) => r.currency },
    { header: "INR value", value: (r) => money(r.inrMinor) },
    { header: "Status", value: (r) => r.status },
    { header: "Method", value: (r) => r.method ?? "" },
    { header: "Reference", value: (r) => r.referenceId ?? "" },
    { header: "Scheduled for", value: (r) => r.scheduledFor ?? "" },
    { header: "Paid at", value: (r) => day(r.paidAt) },
    { header: "Created at", value: (r) => day(r.createdAt) },
    { header: "Role", value: (r) => r.notes ?? "" },
    { header: "Ops note", value: (r) => r.opsNote ?? "" },
    { header: "Heat", value: (r) => heatCsv(r.heat) },
  ];
  // Fail closed: no audit row, no file.
  try {
    await recordAdminAudit(getDb(), { adminId: session.uid, action: "export.payouts", targetType: "payout", meta: { view: "payouts", rows: rows.length, filters: params } }, { strict: true });
  } catch (err) {
    console.error("[admin/payouts/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }

  return csvResponse(toCsv(rows, columns), csvFilename("payouts"));
}
