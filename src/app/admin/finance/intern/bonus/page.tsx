import type { Metadata } from "next";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { BonusTable } from "@/components/admin/finance/intern-bonus-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { internTabPath } from "@/lib/admin/finance/contract";
import type { BonusBoardRow } from "@/lib/admin/finance/intern-bonus";
import { loadBonusBoard } from "@/lib/admin/finance/intern-bonus-load";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Completion bonus · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const sum = (rows: BonusBoardRow[]) => rows.reduce((s, r) => s + (r.amountMinor ?? 0), 0);

/** The header's one finding: what is ready to pay now, and what the running internships will add. */
function finding(rows: BonusBoardRow[]): string {
  const upcoming = rows.filter((r) => r.status === "upcoming");
  const pending = rows.filter((r) => r.status === "pending");
  const paid = rows.filter((r) => r.status === "paid");
  return `${inr(sum(upcoming))} to pay now for ${upcoming.length} completed ${upcoming.length === 1 ? "internship" : "internships"} · ${inr(sum(pending))} pending on ${pending.length} running · ${inr(sum(paid))} paid.`;
}

/** Billing › Intern › Completion bonus (owner notebook, 3 Dec 2026): every internship hire's bonus, Pending → Upcoming → Paid, and Log payment. */
export default async function InternBonusPage() {
  const [rows, session] = await Promise.all([loadBonusBoard().catch((e) => (console.error("[finance/intern/bonus] load", e), null)), getSession()]);
  const canWrite = allows(session?.permissions, ["transactions:write"]);

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="bonus" subtitle={rows ? finding(rows) : undefined} />
      {rows ? (
        <BonusTable rows={rows} canWrite={canWrite} />
      ) : (
        <Panel>
          <AdminLoadError what="the completion bonuses" retryHref={internTabPath("bonus")} />
        </Panel>
      )}
    </div>
  );
}
