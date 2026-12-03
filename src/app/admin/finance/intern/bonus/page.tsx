import type { Metadata } from "next";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { BonusTable, type BonusTableRow } from "@/components/admin/finance/intern-bonus-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { internTabPath } from "@/lib/admin/finance/contract";
import { loadCompletionBonuses } from "@/lib/admin/completion-bonus-list";
import { bonusStatusOf } from "@/lib/admin/completion-bonus-rows";
import { allows } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Completion bonus · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** Billing & payments › Intern › Completion bonus (owner spec, 3 Dec 2026): the same rows as the Payouts bonus list. */
export default async function InternBonusPage() {
  const canWrite = allows((await getSession())?.permissions, ["transactions:write"]);
  const data = await loadCompletionBonuses().catch((e) => (console.error("[finance/intern/bonus] load", e), null));
  const rows: BonusTableRow[] | null = data
    ? data.map((r) => ({
        proposalId: r.proposalId,
        internName: r.internName,
        internEmail: r.internEmail,
        internPhone: r.internPhone ?? null,
        companyName: r.companyName,
        projectName: r.projectName,
        band: r.bandId,
        completedAt: iso(r.completedAt),
        amountMinor: r.amountMinor,
        payoutId: r.payoutId,
        status: bonusStatusOf(r.payoutStatus),
        referenceId: r.referenceId,
        paidAt: iso(r.paidAt),
      }))
    : null;
  const owed = rows?.filter((r) => r.status !== "paid") ?? [];
  const owedMinor = owed.reduce((s, r) => s + (r.amountMinor ?? 0), 0);
  const subtitle = rows ? (owed.length ? `${owed.length} ${owed.length === 1 ? "bonus" : "bonuses"} to pay, ${formatMoney(owedMinor, "INR", { zeroLabel: false })}.` : "Every completion bonus is paid.") : undefined;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader tab="bonus" subtitle={subtitle} />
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
