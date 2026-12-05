import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerHoursRefundsTable } from "@/components/admin/finance/employer-hours-refunds-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { addMoney, formatMoneyTotal, NO_MONEY } from "@/lib/admin/billing/currency";
import { employerTabItems, financeHref } from "@/lib/admin/finance/contract";
import type { HoursRefundRow } from "@/lib/admin/finance/employer-hours-refund";
import { loadEmployerHoursRefunds } from "@/lib/admin/finance/employer-hours-refund-load";
import { loadEmployerRefundCases } from "@/lib/admin/finance/employer-refund-cases-load";
import { CASE_LIST_STATE, caseInRefundList, coveredByHours, type RefundCase } from "@/lib/admin/finance/employer-refund-cases";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { todayIst } from "@/lib/offer";

/** The header's one line: what is owed back (₹ and $ apart) on the rows under To refund, and how many months still wait on a timesheet. */
function finding(rows: HoursRefundRow[], cases: RefundCase[]): string {
  const hoursDue = rows.filter((r) => r.state === "refund");
  const casesDue = cases.filter((c) => CASE_LIST_STATE[c.status] === "refund");
  const count = hoursDue.length + casesDue.length;
  let total = NO_MONEY;
  for (const r of hoursDue) total = addMoney(total, r.refundMinor, r.currency);
  for (const c of casesDue) if (c.owedMinor != null) total = addMoney(total, Math.max(0, c.owedMinor - c.refundedMinor), c.currency);
  const unknown = casesDue.filter((c) => c.owedMinor == null).length;
  const waiting = rows.filter((r) => r.state === "waiting").length;
  const owed = count ? `${formatMoneyTotal(total, "split")} to refund on ${count} ${count === 1 ? "row" : "rows"}${unknown ? ` (${unknown} amount unknown)` : ""}` : "Nothing to refund";
  return `${owed}${waiting ? ` · ${waiting} waiting on a timesheet` : ""}.`;
}

/**
 * Billing › Employers › Refunds (owner sketch, 4 Dec 2026): each running internship's current month, hours worked against
 * hours paid, and the refund, with Log refund and Add a manual refund. The payment cases (paid twice, wrong amount, offers
 * not hired, unused hours of an earlier month, refunded orders) are rows of the same list (owner, 5 Dec 2026: one list).
 */
export async function EmployerRefunds() {
  const today = todayIst();
  const fail = (what: string) => (e: unknown) => (console.error(`[finance/employers] ${what} load`, e), null);
  const [hours, cases, session] = await Promise.all([loadEmployerHoursRefunds().catch(fail("hours refunds")), loadEmployerRefundCases().catch(fail("refund cases")), getSession()]);
  const mayWrite = allows(session?.permissions, ["transactions:write"]);
  const retry = financeHref("employers", { view: "refunds" });
  const listed = hours && cases ? cases.filter((c) => caseInRefundList(c) && !coveredByHours(c, hours.rows)) : null;
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={hours && listed ? finding(hours.rows, listed) : undefined} />
      <ViewTabs label="Employer billing" active="refunds" items={employerTabItems()} />
      {hours && listed ? (
        <EmployerHoursRefundsTable rows={hours.rows} cases={listed} sheets={hours.sheets} canWrite={mayWrite} today={today} />
      ) : (
        <Panel>
          <AdminLoadError what="the refunds" retryHref={retry} />
        </Panel>
      )}
    </div>
  );
}
