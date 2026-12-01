import { and, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { getDb, schema } from "@/lib/db";
import { q } from "@/lib/college/sql";
import { INTERN_SORTS, loadInterns } from "@/lib/admin/intern-query";
import { csvFilename, csvResponse, toCsv, type CsvColumn } from "@/lib/admin/csv";
import { payoutKindLabel } from "@/lib/admin/payout-kind";
import { internSheet, needsBank, needsBankExport, parseCols } from "@/lib/admin/intern-columns";
import { todayIstIso } from "@/lib/admin/intern-list";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx";
import { flattenParams, parsePageRequest, periodStart, searchAny } from "@/lib/admin/params";
import { allows, BANK_EXPORT_PERMISSIONS, EXPORT_PERMISSIONS } from "@/lib/admin/permissions";
import { realEmployerId, realEmployers } from "@/lib/admin/scope";
import { LUT_NUMBER, placeOfSupply, sellerStateCode, splitGst } from "@/lib/gst";
import { formatIstStamp } from "@/lib/format";
import { placeLabel } from "@/lib/invoice";
import { invoiceBuyerOf } from "@/lib/invoice-buyer";
import { internFeeGst } from "@/lib/intern-invoice";
import { dateRangeConditions } from "@/lib/admin/date-range";
import { orderRefunds } from "@/lib/refund-accounting";
import { orderReview } from "@/lib/payment-flags";
import { paymentFeeMinor, paymentPromo } from "@/lib/admin/payment-promo";
import { gstCsvCells } from "@/lib/admin/gst-split";
import { promoAudit, promoCsvCells } from "@/lib/admin/payment-audit";
import { loadPromoTerms } from "@/lib/admin/payment-audit-load";
import { loadPaymentMeta } from "@/lib/admin/employer-orders-load";
import { filterProposals, matchesSearch, parseIstDay, proposalTimezone, type TrackerFilters } from "@/lib/admin/tracker";
import { parseOffer } from "@/lib/offer";
import { EXPORT_MAX_ROWS, loadProjectsExport } from "@/lib/admin/projects-board";
import { engagementOf, MODE_LABEL, payLines, projectStatus } from "@/lib/admin/projects-board-pure";

import { getSession } from "@/lib/auth";

/**
 * Admin export (CSV; the Candidates one is an .xlsx of the visible columns).
 *
 * The export honours the exact filters on screen. This matters: an export that
 * ignores the filter means the person reconciling the file is working from a
 * different population than the person who set the filters, and neither can
 * tell from the file itself.
 *
 * This is a **read**, so it uses `requireRole` rather than `requireMutation` -
 * it issues no state change and therefore needs no CSRF token. That also keeps
 * it usable as a plain `<a download>`, which is what makes the browser's own
 * "download" affordance work.
 *
 * Hard-capped at 10,000 rows: past that the response stops being a file and
 * starts being a denial of service against the admin's own database.
 */

const MAX_ROWS = 10_000;

/** The live session (role re-read from the DB), admin only. */
async function readSession() {
  const session = await getSession();
  return !session || session.role !== "admin" ? null : session;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "interns";

  const session = await readSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }
  if (!allows(session.permissions, EXPORT_PERMISSIONS[type] ?? null)) {
    return new NextResponse("Your role doesn't include this export. Ask a super admin for access.", { status: 403 });
  }

  const params = flattenParams(Object.fromEntries(url.searchParams.entries()));
  const req2 = parsePageRequest(params);

  switch (type) {
    case "interns":
      return exportInterns(req2.search, params, session);
    case "companies":
      return exportCompanies(req2.search, params, session.uid);
    case "projects":
      return exportProjects(req2.search, params, session.uid);
    case "proposals":
      return exportProposals(req2.search, params, session.uid);
    case "payments":
      return exportPayments(req2.search, params, session.uid);
    case "payouts":
      return exportPayouts(req2.search, params, session.uid);
    case "intern-payments":
      return exportInternPayments(req2.search, params);
    default:
      return NextResponse.json({ error: `Unknown export type "${type}"` }, { status: 400 });
  }
}

/** Fail closed, like the candidate export: no audit row, no file. Null when the row was written. */
async function auditExport(adminId: string, action: "export.companies" | "export.projects" | "export.proposals" | "export.payouts", targetType: string, rows: number, filters: Record<string, string>) {
  try {
    await recordAdminAudit(getDb(), { adminId, action, targetType, targetId: null, meta: { rows, filters } }, { strict: true });
    return null;
  } catch (err) {
    console.error("[admin/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
}

async function exportInterns(search: string, params: Record<string, string>, session: NonNullable<Awaited<ReturnType<typeof readSession>>>) {
  // The list's own query (filters, sort, money facts), only without paging,
  // so the file holds exactly the rows the screen shows, in the visible columns.
  const sortKey = INTERN_SORTS.find((k) => k === params.sort) ?? "created";
  const dir: "asc" | "desc" =
    params.dir === "asc" || params.dir === "desc"
      ? params.dir
      : sortKey === "name" || sortKey === "email" || sortKey === "next"
        ? "asc"
        : "desc";
  const cols = parseCols(params.cols);
  const fullAccountNumbers = needsBankExport(cols);
  if (fullAccountNumbers && !allows(session.permissions, BANK_EXPORT_PERMISSIONS)) {
    return new NextResponse("Exporting account numbers needs the Record payouts permission. Hide Account number to export the rest.", { status: 403 });
  }
  const { rows, total } = await loadInterns(params, { search, limit: MAX_ROWS, offset: 0 }, sortKey, dir, {
    bank: needsBank(cols),
    fullAccount: fullAccountNumbers,
    maxRows: MAX_ROWS,
  });
  if (total > MAX_ROWS) return new NextResponse("More than 10,000 candidates match; narrow the filters.", { status: 400 });

  // Fail closed: no audit row, no file.
  const filters = Object.fromEntries(Object.entries(params).filter(([k]) => k !== "cols"));
  try {
    await recordAdminAudit(getDb(), {
      adminId: session.uid,
      action: "export.interns",
      targetType: "intern",
      targetId: null,
      meta: { columns: [...cols], rows: rows.length, fullAccountNumbers, filters },
    }, { strict: true });
  } catch (err) {
    console.error("[admin/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }

  const sheet = internSheet(rows, cols);
  return new Response(new Uint8Array(buildXlsx("Interns", sheet.rows, sheet.moneyCols)), {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="interns-${todayIstIso()}.xlsx"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function exportCompanies(search: string, params: Record<string, string>, adminId: string) {
  const db = getDb();

  const conditions: (SQL | undefined)[] = [
    searchAny(
      [
        sql`${schema.employers.companyName}`,
        sql`${schema.employers.companyEmail}`,
        sql`${schema.employers.city}`,
        sql`${schema.employers.primaryContactName}`,
        sql`${schema.employers.country}`,
        sql`${schema.employers.phoneNumber}`,
      ],
      search,
    ),
    realEmployers(),
    params.status ? eq(schema.employers.isActive, params.status === "active") : undefined,
    params.setup === "complete" ? eq(schema.employers.onboardingCompleted, true) : undefined,
    params.setup === "incomplete" ? eq(schema.employers.onboardingCompleted, false) : undefined,
    // Legacy has none / applied / approved; a stored "rejected" reads as none (ADP-03).
    params.fte === "none"
      ? sql`coalesce(nullif(${schema.employers.internationalFteStatus}, ''), 'none') in ('none', 'rejected')`
      : params.fte
        ? eq(schema.employers.internationalFteStatus, params.fte)
        : undefined,
  ].filter(Boolean) as SQL[];

  const where = conditions.length
    ? sql`${conditions.reduce((acc, c) => sql`${acc} and ${c}`)}`
    : undefined;

  const rows = await db
    .select({
      companyName: schema.employers.companyName,
      contactName: schema.employers.name,
      email: schema.employers.companyEmail,
      phone: schema.employers.phoneNumber,
      city: schema.employers.city,
      state: schema.employers.state,
      country: schema.employers.country,
      size: schema.employers.companySize,
      setupCompleted: schema.employers.setupCompleted,
      onboardingCompleted: schema.employers.onboardingCompleted,
      internationalFteStatus: schema.employers.internationalFteStatus,
      isActive: schema.employers.isActive,
      createdAt: schema.employers.createdAt,
    })
    .from(schema.employers)
    .where(where)
    .orderBy(desc(schema.employers.createdAt))
    .limit(MAX_ROWS);

  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Company", value: (r) => r.companyName },
    { header: "Contact", value: (r) => r.contactName },
    { header: "Email", value: (r) => r.email },
    { header: "Phone", value: (r) => r.phone },
    { header: "City", value: (r) => r.city },
    { header: "State", value: (r) => r.state },
    { header: "Country", value: (r) => r.country },
    { header: "Size", value: (r) => r.size },
    { header: "Setup complete", value: (r) => (r.setupCompleted ? "yes" : "no") },
    { header: "Onboarding complete", value: (r) => (r.onboardingCompleted ? "yes" : "no") },
    { header: "International FTE", value: (r) => (r.internationalFteStatus && r.internationalFteStatus !== "none" && r.internationalFteStatus !== "rejected" ? r.internationalFteStatus : "") },
    { header: "Account", value: (r) => (r.isActive ? "active" : "inactive") },
    { header: "Joined (IST)", value: (r) => formatIstStamp(r.createdAt) },
  ];

  const refused = await auditExport(adminId, "export.companies", "employer", rows.length, params);
  if (refused) return refused;
  return csvResponse(toCsv(rows, columns), csvFilename("companies"));
}

async function exportProjects(_search: string, params: Record<string, string>, adminId: string) {
  // The Projects page's own loader (every filter and the company sort, unpaged), so the file holds the rows on screen.
  const rows = await loadProjectsExport(params);
  if (!rows) return new NextResponse(`More than ${EXPORT_MAX_ROWS.toLocaleString("en-IN")} projects match; narrow the filters.`, { status: 400 });

  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Company", value: (r) => r.companyName },
    { header: "Project", value: (r) => r.name },
    { header: "Skills", value: (r) => r.skills.join("; ") },
    { header: "City", value: (r) => r.city },
    { header: "State", value: (r) => r.state },
    { header: "Preferred locations", value: (r) => r.preferredLocations.join("; ") },
    { header: "Work mode", value: (r) => MODE_LABEL[r.locationType] ?? r.locationType },
    { header: "Engagement", value: (r) => engagementOf(r).engagement },
    { header: "Full-time after internship", value: (r) => engagementOf(r).ftAfterInternship },
    { header: "Pay", value: (r) => payLines(r.pay).join("; ") || "No offers yet" },
    { header: "Scope of work", value: (r) => r.scope },
    { header: "Status", value: (r) => projectStatus(r).label },
    { header: "Deactivation reason", value: (r) => (r.takenDownAt ? (r.takenDownReason ?? "") : "") },
    { header: "Posted (IST)", value: (r) => formatIstStamp(r.createdAt) },
    { header: "Offers sent", value: (r) => r.offersSent },
    { header: "Hires", value: (r) => r.hires },
  ];

  const refused = await auditExport(adminId, "export.projects", "project", rows.length, params);
  if (refused) return refused;
  return csvResponse(toCsv(rows, columns), csvFilename("projects"));
}

/**
 * Proposals, with the tracker's own filters (src/lib/admin/tracker.ts): exact
 * company / candidate ids, timezone, IST date range, status, flow, offer type
 * and the word search. Filtered in memory after one bounded query, exactly as
 * the tracker page does, so the file and the screen hold the same rows.
 */
async function exportProposals(search: string, params: Record<string, string>, adminId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.proposals.id,
      internId: schema.proposals.internId,
      employerId: schema.proposals.employerId,
      internName: sql<string>`${schema.users.firstName} || ' ' || ${schema.users.lastName}`,
      internEmail: schema.users.email,
      companyName: schema.employers.companyName,
      projectName: schema.projects.projectName,
      projectTimezone: schema.projects.timezone,
      status: schema.proposals.status,
      flowType: schema.proposals.flowType,
      currency: schema.proposals.currency,
      offerDetails: schema.proposals.offerDetails,
      createdAt: schema.proposals.createdAt,
      hiredAt: schema.proposals.hiredAt,
    })
    .from(schema.proposals)
    .innerJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
    .innerJoin(schema.employers, eq(schema.employers.id, schema.proposals.employerId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.proposals.projectId))
    .where(
      and(
        realEmployerId(schema.proposals.employerId),
        params.status ? eq(schema.proposals.status, params.status) : undefined,
        params.flow ? eq(schema.proposals.flowType, params.flow) : undefined,
      ),
    )
    .orderBy(desc(schema.proposals.createdAt))
    .limit(MAX_ROWS);

  const filters: TrackerFilters = {
    from: parseIstDay(params.from),
    to: parseIstDay(params.to, true),
    company: params.company ?? "",
    intern: params.intern ?? "",
    tz: params.tz ?? "",
  };
  const kept = filterProposals(rows, filters).filter((p) => {
    const offer = parseOffer(p.offerDetails, p.currency);
    return (
      matchesSearch([p.internName, p.internEmail, p.companyName, p.projectName, offer.roleTitle], search) &&
      (!params.kind || (params.kind === "fulltime" ? Boolean(offer.fullTime) : !offer.fullTime))
    );
  });

  const columns: CsvColumn<(typeof kept)[number]>[] = [
    { header: "Intern", value: (r) => r.internName },
    { header: "Intern email", value: (r) => r.internEmail },
    { header: "Company", value: (r) => r.companyName },
    { header: "Project", value: (r) => r.projectName },
    { header: "Role", value: (r) => parseOffer(r.offerDetails, r.currency).roleTitle ?? "" },
    { header: "Offer type", value: (r) => (parseOffer(r.offerDetails, r.currency).fullTime ? "full-time" : "internship") },
    { header: "Timezone", value: (r) => proposalTimezone(r) ?? "" },
    { header: "Status", value: (r) => r.status },
    { header: "Flow", value: (r) => r.flowType },
    { header: "Sent", value: (r) => (r.createdAt ? r.createdAt.toISOString() : "") },
    { header: "Hired", value: (r) => (r.hiredAt ? r.hiredAt.toISOString() : "") },
  ];

  const refused = await auditExport(adminId, "export.proposals", "proposal", kept.length, params);
  if (refused) return refused;
  return csvResponse(toCsv(kept, columns), csvFilename("proposals"));
}

/** Paid college seat batches, with the GST split the seat invoice prints (`?type=payments&source=college`). */
async function exportCollegeBatches(search: string, params: Record<string, string>) {
  const b = schema.collegeSeatBatches;
  const parts = [
    eq(b.status, params.status || "paid"),
    searchAny([sql`${schema.colleges.name}`, sql`coalesce(${b.invoiceNumber}, '')`, sql`coalesce(${b.referenceId}, '')`], search),
    ...dateRangeConditions(b.paidAt, params),
  ].filter(Boolean) as SQL[];
  const rows = await getDb()
    .select({
      invoiceNumber: b.invoiceNumber,
      batchId: b.id,
      referenceId: b.referenceId,
      method: b.method,
      college: schema.colleges.name,
      gstin: schema.colleges.gstin,
      state: schema.colleges.state,
      seats: b.seats,
      amountMinor: b.amountMinor,
      status: b.status,
      paidAt: b.paidAt,
      createdAt: b.createdAt,
    })
    .from(b)
    .innerJoin(schema.colleges, eq(schema.colleges.id, b.collegeId))
    .where(and(...parts))
    .orderBy(desc(b.createdAt))
    .limit(MAX_ROWS);
  const split = (r: (typeof rows)[number]) => splitGst(r.amountMinor, placeOfSupply({ currency: "INR", gstin: r.gstin, state: r.state }), sellerStateCode());
  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Source", value: () => "College" },
    { header: "Invoice number", value: (r) => r.invoiceNumber ?? "" },
    { header: "Batch ID", value: (r) => r.batchId },
    { header: "Payment reference", value: (r) => r.referenceId ?? "" },
    { header: "Method", value: (r) => r.method ?? "" },
    { header: "College", value: (r) => r.college },
    { header: "Seats", value: (r) => String(r.seats) },
    { header: "Amount", value: (r) => (r.amountMinor / 100).toFixed(2) },
    { header: "Currency", value: () => "INR" },
    { header: "Amount before GST", value: (r) => (split(r).baseMinor / 100).toFixed(2) },
    { header: "GST", value: (r) => ((r.amountMinor - split(r).baseMinor) / 100).toFixed(2) },
    { header: "CGST", value: (r) => (split(r).cgstMinor / 100).toFixed(2) },
    { header: "SGST", value: (r) => (split(r).sgstMinor / 100).toFixed(2) },
    { header: "IGST", value: (r) => (split(r).igstMinor / 100).toFixed(2) },
    { header: "Buyer GSTIN", value: (r) => r.gstin ?? "" },
    { header: "Status", value: (r) => r.status },
    { header: "Paid at (IST)", value: (r) => formatIstStamp(r.paidAt) },
    { header: "Created at (IST)", value: (r) => formatIstStamp(r.createdAt) },
    { header: "LUT number", value: () => LUT_NUMBER },
    // Wave 2, last so the old positions hold: the total and the kind of GST (the CGST / SGST / IGST parts are above).
    { header: "Total GST", value: (r) => gstCsvCells(split(r)).total },
    { header: "GST type", value: (r) => gstCsvCells(split(r)).type },
  ];
  return csvResponse(toCsv(rows, columns), csvFilename("college-payments"));
}

async function exportPayments(search: string, params: Record<string, string>, adminId?: string) {
  if (params.source === "college") return exportCollegeBatches(search, params);
  const db = getDb();

  const where = searchAny(
    [
      sql`${schema.employerPayments.orderId}`,
      sql`${schema.employerPayments.paymentId}`,
      sql`${schema.employers.companyName}`,
      sql`${schema.employers.companyEmail}`,
    ],
    search,
  );

  const since = periodStart(params.period);
  const parts = [
    where,
    params.status ? eq(schema.employerPayments.status, params.status) : undefined,
    params.currency ? eq(schema.employerPayments.currency, params.currency) : undefined,
    since ? gte(schema.employerPayments.createdAt, since) : undefined,
    // The custom From/To on the ledger (ADM-07), on the column the screen shows as Date (paid, else created).
    ...dateRangeConditions(sql`coalesce(${schema.employerPayments.paidAt}, ${schema.employerPayments.createdAt})`, params),
  ].filter(Boolean) as SQL[];
  const combined = parts.length ? sql`${parts.reduce((acc, c) => sql`${acc} and ${c}`)}` : undefined;

  const liveRows = await db
    .select({
      id: schema.employerPayments.id,
      invoiceNumber: schema.employerPayments.invoiceNumber,
      raw: schema.employerPayments.raw,
      orderId: schema.employerPayments.orderId,
      paymentId: schema.employerPayments.paymentId,
      companyName: schema.employers.companyName,
      companyEmail: schema.employers.companyEmail,
      amountMinor: schema.employerPayments.amountMinor,
      currency: schema.employerPayments.currency,
      status: schema.employerPayments.status,
      gateway: schema.employerPayments.gateway,
      paidAt: schema.employerPayments.paidAt,
      createdAt: schema.employerPayments.createdAt,
      country: schema.employers.country,
      gstin: schema.employers.gstNumber,
      pincode: schema.employers.billingPincode,
      state: schema.employers.state,
    })
    .from(schema.employerPayments)
    .innerJoin(schema.employers, eq(schema.employers.id, schema.employerPayments.employerId))
    .where(combined)
    .orderBy(desc(schema.employerPayments.createdAt))
    .limit(MAX_ROWS);
  // GST and the buyer columns come from the buyer frozen on the order at payment, as the invoice prints them;
  // a company that later edits its country, state or GSTIN must not change an issued invoice's tax.
  const rows = liveRows.map((r) => {
    const b = invoiceBuyerOf(r.raw, { companyName: r.companyName, country: r.country, gstNumber: r.gstin, billingPincode: r.pincode, state: r.state });
    return { ...r, country: b.country ?? null, gstin: b.gstin ?? null, pincode: b.pincode ?? null, state: b.state ?? null };
  });

  // Type, channel and paid state (lib/admin/payment-kind) and each code's own row, for the promo audit's percent and "College code" label.
  const [kinds, terms] = await Promise.all([loadPaymentMeta(rows), loadPromoTerms(rows.map((r) => paymentPromo(r.raw).code))]);
  const audit = (r: (typeof rows)[number]) => {
    const p = paymentPromo(r.raw, undefined, r.amountMinor);
    return promoCsvCells(promoAudit({ code: p.code, discountMinor: p.discountMinor, amountMinor: r.amountMinor, collegePromo: false, terms: p.code ? terms.get(p.code.toLowerCase()) : null, feeMinor: paymentFeeMinor(r.raw) }));
  };
  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Invoice number", value: (r) => r.invoiceNumber ?? "" },
    { header: "Order ID", value: (r) => r.orderId },
    { header: "Payment ID", value: (r) => r.paymentId ?? "" },
    { header: "Company", value: (r) => r.companyName },
    { header: "Email", value: (r) => r.companyEmail },
    { header: "Amount", value: (r) => (r.amountMinor / 100).toFixed(2) },
    { header: "Currency", value: (r) => r.currency },
    // 18% GST is included in INR amounts; USD (export) carries none.
    { header: "Amount before GST", value: (r) => (gstOf(r).baseMinor / 100).toFixed(2) },
    { header: "GST", value: (r) => ((r.amountMinor - gstOf(r).baseMinor) / 100).toFixed(2) },
    // The split the invoice prints, for the accounts team's GST return.
    { header: "CGST", value: (r) => (gstOf(r).cgstMinor / 100).toFixed(2) },
    { header: "SGST", value: (r) => (gstOf(r).sgstMinor / 100).toFixed(2) },
    { header: "IGST", value: (r) => (gstOf(r).igstMinor / 100).toFixed(2) },
    { header: "Buyer GSTIN", value: (r) => r.gstin ?? "" },
    { header: "Billing PIN code", value: (r) => r.pincode ?? "" },
    { header: "Place of supply", value: (r) => placeLabel(placeOf(r)) },
    { header: "Discount", value: (r) => (paymentPromo(r.raw, undefined, r.amountMinor).discountMinor / 100).toFixed(2) },
    { header: "Promo code", value: (r) => paymentPromo(r.raw).code ?? "" },
    { header: "Refunded", value: (r) => (orderRefunds(r).refundedMinor / 100).toFixed(2) },
    { header: "Net of refunds", value: (r) => ((r.amountMinor - orderRefunds(r).refundedMinor) / 100).toFixed(2) },
    { header: "Status", value: (r) => r.status },
    { header: "Needs review", value: (r) => orderReview(r.raw).reasons.map((x) => x.label).join("; ") },
    { header: "Gateway", value: (r) => r.gateway },
    { header: "Paid at (IST)", value: (r) => formatIstStamp(r.paidAt) },
    { header: "Created at (IST)", value: (r) => formatIstStamp(r.createdAt) },
    { header: "LUT number", value: () => LUT_NUMBER },
    // Wave 2, last so the old positions hold: total GST and its kind (Export for dollars), the promo audit, type and channel.
    { header: "Total GST", value: (r) => gstCsvCells(gstOf(r)).total },
    { header: "GST type", value: (r) => gstCsvCells(gstOf(r)).type },
    { header: "Code applied", value: (r) => audit(r).code },
    { header: "Discount %", value: (r) => audit(r).percent },
    { header: "Net payable", value: (r) => audit(r).net },
    { header: "Type", value: (r) => kinds.get(r.id)?.kind ?? "" },
    { header: "Channel", value: (r) => kinds.get(r.id)?.channel ?? "" },
    { header: "Paid state", value: (r) => kinds.get(r.id)?.paidState ?? "" },
  ];

  // Billing data (company emails, GSTINs, amounts): fail closed like the candidate export, no audit row, no file.
  try {
    await recordAdminAudit(getDb(), { adminId: adminId ?? "unknown", action: "export.payments", targetType: "employer_payments", targetId: null, meta: { rows: rows.length, filters: params } }, { strict: true });
  } catch (err) {
    console.error("[admin/export] audit insert failed", err);
    return NextResponse.json({ error: "Could not record the export" }, { status: 500 });
  }
  return csvResponse(toCsv(rows, columns), csvFilename("payments"));
}

type GstRow = { amountMinor: number; currency: string; country: string | null; gstin: string | null; pincode: string | null; state: string | null };
const placeOf = (r: GstRow) => placeOfSupply({ currency: r.currency, country: r.country, gstin: r.gstin, pincode: r.pincode, state: r.state });
function gstOf(r: GstRow) {
  return splitGst(r.amountMinor, placeOf(r), sellerStateCode());
}

/** Payouts to interns (stipends and completion bonuses; the Kind column tells them apart), honouring the payouts page filters. */
async function exportPayouts(search: string, params: Record<string, string>, adminId: string) {
  const db = getDb();
  const since = periodStart(params.period);
  // Company name too, as the payouts list searches it (ADP-27).
  const company = sql`coalesce((select e.company_name from ${schema.employers} e where e.id::text = ${q(schema.internPayouts, schema.internPayouts.raw)}->>'employerId'), '')`;
  const parts = [
    searchAny([sql`${schema.users.firstName}`, sql`${schema.users.lastName}`, sql`${schema.users.email}`, sql`coalesce(${schema.internPayouts.referenceId}, '')`, company], search),
    params.status ? eq(schema.internPayouts.status, params.status) : undefined,
    params.currency ? eq(schema.internPayouts.currency, params.currency) : undefined,
    since ? gte(schema.internPayouts.createdAt, since) : undefined,
    ...dateRangeConditions(schema.internPayouts.createdAt, params),
  ].filter(Boolean) as SQL[];
  const rows = await db
    .select({
      intern: sql<string>`${schema.users.firstName} || ' ' || ${schema.users.lastName}`,
      email: schema.users.email,
      kind: schema.internPayouts.kind,
      amountMinor: schema.internPayouts.amountMinor,
      currency: schema.internPayouts.currency,
      status: schema.internPayouts.status,
      method: schema.internPayouts.method,
      referenceId: schema.internPayouts.referenceId,
      raw: schema.internPayouts.raw,
      notes: schema.internPayouts.notes,
      paidAt: schema.internPayouts.paidAt,
      createdAt: schema.internPayouts.createdAt,
    })
    .from(schema.internPayouts)
    .innerJoin(schema.users, eq(schema.users.id, schema.internPayouts.internId))
    .where(parts.length ? sql`${parts.reduce((acc, c) => sql`${acc} and ${c}`)}` : undefined)
    .orderBy(desc(schema.internPayouts.createdAt))
    .limit(MAX_ROWS);
  const meta = (r: (typeof rows)[number], k: string) => String((r.raw as Record<string, unknown> | null)?.[k] ?? "");
  // The payout stores the employer's id; the file needs the company name (ADM-09).
  const employerIds = [...new Set(rows.map((r) => meta(r, "employerId")).filter(Boolean))];
  const companyName = new Map<string, string>();
  if (employerIds.length) {
    const named = await db
      .select({ id: schema.employers.id, name: schema.employers.companyName })
      .from(schema.employers)
      .where(inArray(schema.employers.id, employerIds));
    for (const e of named) companyName.set(e.id, e.name);
  }
  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Intern", value: (r) => r.intern },
    { header: "Email", value: (r) => r.email },
    { header: "Kind", value: (r) => payoutKindLabel(r.kind) },
    { header: "Amount", value: (r) => (r.amountMinor / 100).toFixed(2) },
    { header: "Currency", value: (r) => r.currency },
    { header: "Status", value: (r) => r.status },
    { header: "Method", value: (r) => r.method ?? "" },
    { header: "Reference", value: (r) => r.referenceId ?? "" },
    { header: "Scheduled for", value: (r) => meta(r, "scheduledFor") },
    { header: "Employer", value: (r) => companyName.get(meta(r, "employerId")) ?? "" },
    // `notes` holds the placement title; the staff note lives in raw.opsNote.
    { header: "Proposal", value: (r) => [r.notes, companyName.get(meta(r, "employerId"))].filter(Boolean).join(" / ") },
    { header: "Proposal ID", value: (r) => meta(r, "proposalId") },
    { header: "Notes", value: (r) => meta(r, "opsNote") },
    { header: "Paid at (IST)", value: (r) => formatIstStamp(r.paidAt) },
    { header: "Created at (IST)", value: (r) => formatIstStamp(r.createdAt) },
  ];
  const refused = await auditExport(adminId, "export.payouts", "intern_payouts", rows.length, params);
  if (refused) return refused;
  return csvResponse(toCsv(rows, columns), csvFilename("payouts"));
}

/** Intern activation-fee payments. */
async function exportInternPayments(search: string, params: Record<string, string>) {
  const db = getDb();
  const since = periodStart(params.period);
  const parts = [
    searchAny([sql`${schema.users.firstName}`, sql`${schema.users.lastName}`, sql`${schema.users.email}`, sql`${schema.internPayments.orderId}`, sql`${schema.internPayments.paymentId}`, sql`coalesce(${schema.internPayments.invoiceNumber}, '')`], search),
    params.status ? eq(schema.internPayments.status, params.status) : undefined,
    since ? gte(schema.internPayments.createdAt, since) : undefined,
    ...dateRangeConditions(schema.internPayments.createdAt, params),
  ].filter(Boolean) as SQL[];
  const rows = await db
    .select({
      invoiceNumber: schema.internPayments.invoiceNumber,
      onboardingPayment: sql<Record<string, unknown> | null>`${schema.internOnboarding.extraData}->'payment'`,
      intern: sql<string>`${schema.users.firstName} || ' ' || ${schema.users.lastName}`,
      email: schema.users.email,
      orderId: schema.internPayments.orderId,
      paymentId: schema.internPayments.paymentId,
      amountMinor: schema.internPayments.amountMinor,
      currency: schema.internPayments.currency,
      status: schema.internPayments.status,
      raw: schema.internPayments.raw,
      state: schema.internOnboarding.state,
      pinCode: schema.internOnboarding.pinCode,
      paidAt: schema.internPayments.paidAt,
      createdAt: schema.internPayments.createdAt,
    })
    .from(schema.internPayments)
    .innerJoin(schema.users, eq(schema.users.id, schema.internPayments.internId))
    .leftJoin(schema.internOnboarding, eq(schema.internOnboarding.userId, schema.internPayments.internId))
    .where(parts.length ? sql`${parts.reduce((acc, c) => sql`${acc} and ${c}`)}` : undefined)
    .orderBy(desc(schema.internPayments.createdAt))
    .limit(MAX_ROWS);
  const promoOf = (r: (typeof rows)[number]) => paymentPromo(r.raw, r.onboardingPayment, r.amountMinor);
  const gstOf = (r: (typeof rows)[number]) => internFeeGst(r);
  const terms = await loadPromoTerms(rows.map((r) => promoOf(r).code));
  const audit = (r: (typeof rows)[number]) => {
    const p = promoOf(r);
    return promoCsvCells(promoAudit({ code: p.code, discountMinor: p.discountMinor, amountMinor: r.amountMinor, collegePromo: (r.raw as { collegePromo?: unknown } | null)?.collegePromo === true, terms: p.code ? terms.get(p.code.toLowerCase()) : null }));
  };
  const columns: CsvColumn<(typeof rows)[number]>[] = [
    { header: "Invoice number", value: (r) => r.invoiceNumber ?? "" },
    { header: "Intern", value: (r) => r.intern },
    { header: "Email", value: (r) => r.email },
    { header: "Order ID", value: (r) => r.orderId },
    { header: "Payment ID", value: (r) => r.paymentId ?? "" },
    { header: "Amount", value: (r) => (r.amountMinor / 100).toFixed(2) },
    { header: "Currency", value: (r) => r.currency },
    // GST is included in the fee and split by the state frozen on the payment at checkout (Rajasthan 9% + 9%, elsewhere 18% IGST;
    // the profile fills old payments, and no address on file is IGST and flagged).
    { header: "Amount before GST", value: (r) => (gstOf(r).baseMinor / 100).toFixed(2) },
    { header: "GST", value: (r) => ((r.amountMinor - gstOf(r).baseMinor) / 100).toFixed(2) },
    { header: "CGST", value: (r) => (gstOf(r).cgstMinor / 100).toFixed(2) },
    { header: "SGST", value: (r) => (gstOf(r).sgstMinor / 100).toFixed(2) },
    { header: "IGST", value: (r) => (gstOf(r).igstMinor / 100).toFixed(2) },
    { header: "Address missing", value: (r) => (gstOf(r).addressMissing ? "yes" : "") },
    // Legacy keeps the code in the order notes or on the onboarding row (ADM-02).
    { header: "Discount", value: (r) => (promoOf(r).discountMinor / 100).toFixed(2) },
    { header: "Promo code", value: (r) => promoOf(r).code ?? "" },
    { header: "Status", value: (r) => r.status },
    { header: "Paid at (IST)", value: (r) => formatIstStamp(r.paidAt) },
    { header: "Created at (IST)", value: (r) => formatIstStamp(r.createdAt) },
    { header: "LUT number", value: () => LUT_NUMBER },
    // Wave 2, last so the old positions hold.
    { header: "Total GST", value: (r) => gstCsvCells(gstOf(r)).total },
    { header: "GST type", value: (r) => gstCsvCells(gstOf(r)).type },
    { header: "Code applied", value: (r) => audit(r).code },
    { header: "Discount %", value: (r) => audit(r).percent },
    { header: "Net payable", value: (r) => audit(r).net },
  ];
  return csvResponse(toCsv(rows, columns), csvFilename("intern-payments"));
}
