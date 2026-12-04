import { FinanceHeader } from "@/components/admin/finance/finance-header";
import { EmployerHoursRefundsTable } from "@/components/admin/finance/employer-hours-refunds-table";
import { EmployerRefundsTable } from "@/components/admin/finance/employer-refunds-table";
import { ViewTabs } from "@/components/admin/finance/section-view";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { addMoney, formatMoneyTotal, NO_MONEY } from "@/lib/admin/billing/currency";
import { employerLeadTabs, financeHref, VIEW_LABEL, VIEWS } from "@/lib/admin/finance/contract";
import type { HoursRefundRow } from "@/lib/admin/finance/employer-hours-refund";
import { loadEmployerHoursRefunds } from "@/lib/admin/finance/employer-hours-refund-load";
import { loadEmployerRefundCases } from "@/lib/admin/finance/employer-refund-cases-load";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { todayIst } from "@/lib/offer";

/** The header's one line: what the hours owe back (₹ and $ apart), and how many months still wait on a timesheet. */
function finding(rows: HoursRefundRow[]): string {
  const due = rows.filter((r) => r.state === "refund");
  const total = due.reduce((m, r) => addMoney(m, r.refundMinor, r.currency), NO_MONEY);
  const waiting = rows.filter((r) => r.state === "waiting").length;
  const owed = due.length ? `${formatMoneyTotal(total, "split")} to refund on ${due.length} ${due.length === 1 ? "engagement" : "engagements"}` : "Nothing to refund";
  return `${owed}${waiting ? ` · ${waiting} waiting on a timesheet` : ""}.`;
}

/**
 * Billing › Employers › Refunds (owner sketch, 4 Dec 2026): each running internship's current month, hours worked against
 * hours paid, and the refund, with Log refund and Add a manual refund. Below it, every earlier refund case (duplicate or
 * wrong payments, offers not hired, timesheet credits, refunded orders), unchanged.
 */
export async function EmployerRefunds() {
  const today = todayIst();
  const fail = (what: string) => (e: unknown) => (console.error(`[finance/employers] ${what} load`, e), null);
  const [hours, cases, session] = await Promise.all([loadEmployerHoursRefunds().catch(fail("hours refunds")), loadEmployerRefundCases().catch(fail("refund cases")), getSession()]);
  const mayWrite = allows(session?.permissions, ["transactions:write"]);
  const retry = financeHref("employers", { view: "refunds" });
  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <FinanceHeader section="employers" subtitle={hours ? finding(hours.rows) : undefined} />
      <ViewTabs label="Employer billing" active="refunds" items={[...employerLeadTabs(), ...VIEWS.employers.map((v) => ({ key: v, label: VIEW_LABEL[v] ?? v, href: financeHref("employers", { view: v }) }))]} />
      {hours ? (
        <EmployerHoursRefundsTable rows={hours.rows} canWrite={mayWrite} />
      ) : (
        <Panel>
          <AdminLoadError what="the refunds" retryHref={retry} />
        </Panel>
      )}
      <section aria-labelledby="emp-other-refunds" className="space-y-2 pt-2">
        <div>
          <h2 id="emp-other-refunds" className="text-base font-semibold">Other refund cases</h2>
          <p className="text-sm text-text-subtle">Duplicate or wrong payments, offers not hired, timesheet credits and past refunds.</p>
        </div>
        {cases ? (
          <EmployerRefundsTable rows={cases} canWrite={mayWrite} today={today} />
        ) : (
          <Panel>
            <AdminLoadError what="the payment refunds" retryHref={retry} />
          </Panel>
        )}
      </section>
    </div>
  );
}
