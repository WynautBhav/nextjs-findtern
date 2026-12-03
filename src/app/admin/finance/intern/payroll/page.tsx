import type { Metadata } from "next";

import { DataTable, IdentityCell, type Column } from "@/components/admin/data-table";
import { InternHeader } from "@/components/admin/finance/intern-header";
import { EnterPaymentButton } from "@/components/admin/finance/intern-payments-new";
import { NONE, StatStrip } from "@/components/admin/finance/section-view";
import { PrepareInvoiceDialog } from "@/components/admin/invoices/prepare-invoice-dialog";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { StatusBadge } from "@/components/admin/status-badge";
import { internTabPath } from "@/lib/admin/finance/contract";
import { INVOICE_STATUS_LABEL, payrollRows, payrollStrip, type PayrollRow } from "@/lib/admin/finance/intern-payroll";
import { loadPayrollHires } from "@/lib/admin/finance/intern-payroll-load";
import { loadContacts } from "@/lib/admin/contacts";
import { allows } from "@/lib/admin/permissions";
import { flattenParams, parsePageRequest, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";
import { todayIst } from "@/lib/offer";

export const metadata: Metadata = { title: "Payroll (full time) · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false, decimals: 2 });
const usd = (minor: number) => formatMoney(minor, "USD", { zeroLabel: false, decimals: 2 });
const TONE = { due: "warning", paid: "success", void: "neutral" } as const;

/**
 * Billing & payments › Intern › Payroll (full time): the full-time hires Findtern runs payroll for (a USD offer). Each
 * is billed to the company monthly in dollars (the salary passed through plus the payroll fee) and paid to the candidate
 * in rupees. Invoices and the payroll fee are $, salary paid to the candidate is ₹; the two are never added.
 */
export default async function InternPayrollPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const params = flattenParams(await searchParams);
  const req = parsePageRequest(params);
  const canWrite = allows((await getSession())?.permissions, ["transactions:write"]);
  const hires = await loadPayrollHires().catch((e) => (console.error("[finance/intern/payroll] load", e), null));

  const rows = hires ? payrollRows(hires, req.search) : [];
  const contacts = await loadContacts({ users: rows.map((r) => r.internId) });
  const strip = hires ? payrollStrip(hires, new Date(), req.search) : null;
  const toInvoice = rows.filter((r) => r.draft).length;
  const subtitle = hires ? (hires.length === 0 ? "No full-time hire is on payroll yet." : `${hires.length} on payroll. ${toInvoice} ${toInvoice === 1 ? "has" : "have"} an approved month to invoice.`) : undefined;
  const pages = Math.max(1, Math.ceil(rows.length / req.perPage));
  const today = todayIst();

  const columns: Column<PayrollRow>[] = [
    { header: "Candidate", cell: (r) => <IdentityCell name={r.internName} id={r.internId} sub={r.internEmail} href={`/admin/interns/${encodeURIComponent(r.internId)}`} /> },
    { header: "Employer", cell: (r) => r.company },
    { header: "Monthly salary", numeric: true, cell: (r) => (r.monthlyMinor === null ? NONE : usd(r.monthlyMinor)) },
    { header: "Payroll fee", numeric: true, cell: (r) => usd(r.feeMinor) },
    {
      header: "Last invoice",
      cell: (r) =>
        r.lastInvoice ? (
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="nums">{r.lastInvoice.month}</span>
            <StatusBadge tone={TONE[r.lastInvoice.status]} label={INVOICE_STATUS_LABEL[r.lastInvoice.status]} />
          </span>
        ) : (
          NONE
        ),
    },
    { header: "Invoiced to date", numeric: true, cell: (r) => usd(r.invoicedMinor) },
    { header: "Salary paid to candidate", numeric: true, cell: (r) => inr(r.salaryPaidMinor) },
    { header: "Last salary paid on", cell: (r) => (r.lastSalaryPaidAt ? formatDate(r.lastSalaryPaidAt) : NONE) },
    ...(canWrite
      ? [
          {
            header: <span className="sr-only">Actions</span>,
            label: "Actions",
            cell: (r: PayrollRow) => (
              <div className="flex flex-wrap items-center gap-2">
                {r.draft ? <PrepareInvoiceDialog proposalId={r.proposalId} company={r.company} intern={r.internName} contact={{ email: r.internEmail, phone: contacts.get(r.internId)?.phone ?? null }} period={{ start: r.draft.start, end: r.draft.end }} draft={r.draft.lines} today={today} /> : null}
                <EnterPaymentButton variant="outline" label="Record salary paid" preset={{ candidate: { id: r.internId, name: r.internName, email: r.internEmail ?? "", phone: contacts.get(r.internId)?.phone ?? null }, kind: "payroll", proposalId: r.proposalId }} />
              </div>
            ),
          } satisfies Column<PayrollRow>,
        ]
      : []),
  ];

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="payroll" subtitle={subtitle} />
      {strip ? (
        <StatStrip
          stats={[
            { label: "Payroll hires", value: strip.hires.toLocaleString("en-IN") },
            { label: "Invoiced this month", value: usd(strip.invoicedThisMonthMinor) },
            { label: "Fees received", value: usd(strip.feesReceivedMinor) },
            { label: "Salary paid out", value: inr(strip.salaryPaidMinor) },
          ]}
        />
      ) : null}
      {!hires ? (
        <Panel>
          <AdminLoadError what="the payroll hires" retryHref={internTabPath("payroll")} />
        </Panel>
      ) : (
        <DataTable
          basePath={internTabPath("payroll")}
          params={params}
          page={Math.min(req.page, pages)}
          pages={pages}
          total={rows.length}
          perPage={req.perPage}
          rows={rows.slice(req.offset, req.offset + req.perPage)}
          rowKey={(r) => r.proposalId}
          noun="payroll hires"
          caption="Payroll (full time)"
          searchPlaceholder="Search candidate, employer"
          density="compact"
          columns={columns}
          empty={{ title: "No payroll hires yet", body: "A full-time hire at a company abroad (US dollars) appears here once it is hired; Findtern then bills the company monthly and pays the candidate." }}
        />
      )}
    </div>
  );
}
