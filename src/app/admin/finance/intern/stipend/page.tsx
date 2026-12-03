import type { Metadata } from "next";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { EnterPaymentButton } from "@/components/admin/finance/intern-payments-new";
import { StipendTable } from "@/components/admin/finance/intern-stipend-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { internTabPath } from "@/lib/admin/finance/contract";
import { loadStipendRows } from "@/lib/admin/finance/intern-stipend-load";
import { allows } from "@/lib/admin/permissions";
import { flattenParams, type RawSearchParams } from "@/lib/admin/params";
import { getSession } from "@/lib/auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Stipend · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const n = (x: number) => x.toLocaleString("en-IN");

/**
 * Billing & payments › Intern › Stipend (formerly Payments to candidates; owner spec, 3 Dec 2026): one row per hired
 * internship with a stipend, what the next payment is for, its heat, the offer, the liability left and a one-click
 * Log a payment worked out from the approved timesheet. Payroll salaries live on the Payroll tab; refunds and bonuses
 * on their own tabs.
 */
export default async function InternStipendPage({ searchParams }: { searchParams?: Promise<RawSearchParams> }) {
  const { q } = flattenParams(await searchParams);
  const canWrite = allows((await getSession())?.permissions, ["transactions:write"]);
  const rows = await loadStipendRows().catch((e) => (console.error("[finance/intern/stipend] load", e), null));
  const owed = rows?.filter((r) => r.nextMonth !== null) ?? [];
  const remaining = owed.reduce((s, r) => s + r.liability.remainingMinor, 0);
  const overdue = owed.filter((r) => r.status === "overdue").length;
  const subtitle = rows ? `${inr(remaining)} still payable across ${n(owed.length)} ${owed.length === 1 ? "internship" : "internships"}${overdue ? `. ${n(overdue)} overdue.` : "."}` : undefined;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="stipend" subtitle={subtitle} action={canWrite ? <EnterPaymentButton kinds={["stipend"]} /> : undefined} />
      {rows ? (
        <StipendTable rows={rows} canWrite={canWrite} initialQuery={q ?? ""} />
      ) : (
        <Panel>
          <AdminLoadError what="the stipends" retryHref={internTabPath("stipend")} />
        </Panel>
      )}
    </div>
  );
}
