import type { Metadata } from "next";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { RefundsTable } from "@/components/admin/finance/intern-refunds-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { internTabPath } from "@/lib/admin/finance/contract";
import type { RefundRow } from "@/lib/admin/finance/intern-refunds";
import { loadInternRefunds } from "@/lib/admin/finance/intern-refunds-load";
import { canWrite } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { formatDate, formatMoney } from "@/lib/format";
import { todayIst } from "@/lib/offer";

export const metadata: Metadata = { title: "Refunds · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });

/** The header's one finding: what is still owed back if no one is placed, and the next refund date. */
function finding(rows: RefundRow[], today: string): string {
  const eligible = rows.filter((r) => r.status === "eligible");
  const refunded = rows.filter((r) => r.status === "refunded");
  const owed = eligible.reduce((s, r) => s + r.paidMinor, 0);
  const next = eligible.map((r) => r.refundDate).filter((d): d is string => Boolean(d) && d! >= today).sort()[0];
  const back = refunded.reduce((s, r) => s + (r.refunded?.amountMinor ?? 0), 0);
  const parts = [`${inr(owed)} refundable to ${eligible.length} eligible ${eligible.length === 1 ? "candidate" : "candidates"}`];
  if (next) parts.push(`next refund date ${formatDate(`${next}T06:00:00Z`)}`);
  parts.push(`${inr(back)} refunded so far`);
  return `${parts.join(" · ")}.`;
}

/** Billing › Intern › Refunds (owner notebook, 3 Dec 2026): every candidate in the 6-month guarantee, their status worked out from the system, and Log payment. */
export default async function InternRefundPage() {
  const today = todayIst();
  const [rows, session] = await Promise.all([loadInternRefunds({ withPromo: true }).catch((e) => (console.error("[finance/intern/refund] load", e), null)), getSession()]);
  const mayWrite = canWrite(session?.permissions, "/api/admin/finance");

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="refund" subtitle={rows ? finding(rows, today) : undefined} />
      {rows ? (
        <RefundsTable rows={rows} canWrite={mayWrite} today={today} />
      ) : (
        <Panel>
          <AdminLoadError what="the refunds" retryHref={internTabPath("refund")} />
        </Panel>
      )}
    </div>
  );
}
