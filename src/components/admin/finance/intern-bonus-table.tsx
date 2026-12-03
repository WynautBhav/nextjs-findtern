"use client";

import { useRouter } from "next/navigation";

import { PayoutEditor } from "@/components/admin/payout-editor";
import { StatusBadge, type StatusTone } from "@/components/admin/status-badge";
import { BandTag, SmartTable, type SmartColumn } from "@/components/admin/finance/smart-table";
import { formatDate, formatMoney } from "@/lib/format";

/** A completion bonus as the Completion bonus tab shows it (dates as ISO, so it crosses to the client). */
export type BonusTableRow = {
  proposalId: string;
  internName: string;
  internEmail: string | null;
  internPhone?: string | null;
  companyName: string | null;
  projectName: string | null;
  band: "standard" | "skilled" | "assured" | null;
  completedAt: string | null;
  amountMinor: number | null;
  payoutId: string | null;
  status: "not_created" | "pending" | "paid" | "failed";
  referenceId: string | null;
  paidAt: string | null;
};

const LABEL: Record<BonusTableRow["status"], { label: string; tone: StatusTone }> = {
  not_created: { label: "Not created", tone: "warning" },
  pending: { label: "Pending", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  paid: { label: "Paid", tone: "success" },
};
const NONE = <span className="text-text-subtle">—</span>;
const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });

/** Billing & payments › Intern › Completion bonus: every completed internship's bonus, pending ones markable paid here. */
export function BonusTable({ rows, canWrite }: { rows: BonusTableRow[]; canWrite: boolean }) {
  const router = useRouter();
  const columns: SmartColumn<BonusTableRow>[] = [
    { key: "name", header: "Candidate", fixed: true, sortValue: (r) => r.internName, cell: (r) => <div className="min-w-[10rem]"><p className="font-medium">{r.internName}</p><p className="text-xs text-text-subtle">{r.internEmail ?? ""}</p></div> },
    { key: "band", header: "Band", sortValue: (r) => (r.band ? { standard: 1, skilled: 2, assured: 3 }[r.band] : null), cell: (r) => <BandTag band={r.band} score={null} /> },
    { key: "company", header: "Company", sortValue: (r) => r.companyName, cell: (r) => <div><p>{r.companyName ?? "—"}</p><p className="text-xs text-text-subtle">{r.projectName ?? ""}</p></div> },
    { key: "completed", header: "Completed on", sortValue: (r) => r.completedAt, cell: (r) => (r.completedAt ? <span className="nums whitespace-nowrap">{formatDate(r.completedAt)}</span> : NONE) },
    { key: "amount", header: "Bonus", numeric: true, sortValue: (r) => r.amountMinor, cell: (r) => (r.amountMinor === null ? NONE : inr(r.amountMinor)) },
    { key: "status", header: "Status", sortValue: (r) => ["failed", "not_created", "pending", "paid"].indexOf(r.status), cell: (r) => <StatusBadge tone={LABEL[r.status].tone} label={LABEL[r.status].label} /> },
    { key: "paid", header: "Paid on", sortValue: (r) => r.paidAt, cell: (r) => (r.paidAt ? <span className="nums whitespace-nowrap">{formatDate(r.paidAt)}</span> : NONE) },
    { key: "ref", header: "Reference", defaultHidden: true, sortValue: (r) => r.referenceId, cell: (r) => (r.referenceId ? <span className="font-mono text-[0.8125rem]">{r.referenceId}</span> : NONE) },
    ...(canWrite
      ? [{ key: "action", header: "Action", fixed: true, cell: (r: BonusTableRow) => (r.payoutId && r.status === "pending" ? <PayoutEditor payoutId={r.payoutId} initialReference={null} status="pending" summary={`${inr(r.amountMinor ?? 0)} completion bonus`} person={{ name: r.internName, email: r.internEmail, phone: r.internPhone ?? null }} onSaved={() => router.refresh()} /> : null) } satisfies SmartColumn<BonusTableRow>]
      : []),
  ];
  return (
    <SmartTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.proposalId}
      caption="Completion bonuses"
      storageKey="intern-bonus"
      initialSort={[{ key: "status", dir: "asc" }, { key: "completed", dir: "desc" }]}
      searchText={(r) => `${r.internName} ${r.internEmail ?? ""} ${r.companyName ?? ""} ${r.projectName ?? ""} ${r.referenceId ?? ""}`}
      searchPlaceholder="Search candidate, company, reference"
      empty="No internship has completed yet."
    />
  );
}
