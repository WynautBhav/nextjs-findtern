import type { Metadata } from "next";
import Link from "next/link";

import { InternHeader } from "@/components/admin/finance/intern-header";
import { DataSetTable, type DataColumn, type DataRow } from "@/components/admin/finance/smart-table";
import { AdminLoadError, Panel } from "@/components/admin/panel";
import { INTERN_EXTRA_PAGES, internTabPath } from "@/lib/admin/finance/contract";
import { KIND_LABEL } from "@/lib/admin/finance/intern-payments";
import { loadPaymentsData } from "@/lib/admin/finance/intern-payments-load";
import { formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Refund · Intern · Finance · Admin" };
export const dynamic = "force-dynamic";

const COLUMNS: DataColumn[] = [
  { key: "name", header: "Candidate", fixed: true },
  { key: "email", header: "Email" },
  { key: "type", header: "Type", kind: "badge" },
  { key: "amount", header: "Amount", kind: "money" },
  { key: "date", header: "Refunded on", kind: "date" },
  { key: "promo", header: "Promo used", defaultHidden: true },
  { key: "reference", header: "Reference" },
];

/** Billing & payments › Intern › Refund (owner spec, 3 Dec 2026): every refund that went back to a candidate, one row each. */
export default async function InternRefundPage() {
  const data = await loadPaymentsData().catch((e) => (console.error("[finance/intern/refund] load", e), null));
  const person = new Map((data?.people ?? []).map((p) => [p.internId, p]));
  const rows: DataRow[] = (data?.paid ?? [])
    .filter((p) => p.kind === "refund" || p.kind === "guarantee_refund")
    .map((p) => ({
      id: p.id,
      name: person.get(p.internId)?.name || "Candidate",
      email: person.get(p.internId)?.email ?? null,
      type: { label: KIND_LABEL[p.kind], tone: p.kind === "guarantee_refund" ? "info" : "neutral" },
      amount: p.amountMinor,
      date: p.paidAt,
      promo: person.get(p.internId)?.promo ?? null,
      reference: p.referenceId,
    }));
  const total = rows.reduce((s, r) => s + (r.amount as number), 0);
  const subtitle = data ? `${formatMoney(total, "INR", { zeroLabel: false })} refunded to ${rows.length} ${rows.length === 1 ? "candidate" : "candidates"}.` : undefined;

  return (
    <div className="container-page section-y space-y-[var(--admin-gap)]">
      <InternHeader
        tab="refund"
        subtitle={subtitle}
        action={
          <Link href={internTabPath("guarantee")} className="text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {INTERN_EXTRA_PAGES.guarantee} requests
          </Link>
        }
      />
      {data ? (
        <DataSetTable set={{ title: "Refunds to candidates", columns: COLUMNS, rows, initialSort: [{ key: "date", dir: "desc" }] }} storageKey="intern-refund" pageSize={25} />
      ) : (
        <Panel>
          <AdminLoadError what="the refunds" retryHref={internTabPath("refund")} />
        </Panel>
      )}
    </div>
  );
}
