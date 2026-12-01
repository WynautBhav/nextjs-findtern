import { DataTable, IdentityCell, type Column } from "@/components/admin/data-table";
import { StatCard, StatGrid } from "@/components/admin/stat-card";
import { StatusBadge } from "@/components/admin/status-badge";
import { guaranteeTotals, rowsInView, type GuaranteeRefundRow } from "@/lib/admin/guarantee-refunds";
import { parsePageRequest } from "@/lib/admin/params";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { GUARANTEE_REFUND_LABEL, GUARANTEE_VIEW_LABEL, GUARANTEE_VIEWS, type GuaranteeRefundStatus, type GuaranteeView } from "@/lib/guarantee-refund";

import { GuaranteeCsvButton, GuaranteeRefundButton } from "./guarantee-actions";

const TONE: Record<GuaranteeRefundStatus, "success" | "warning" | "danger" | "info" | "neutral"> = {
  not_started: "neutral",
  running: "info",
  due: "warning",
  overdue: "danger",
  not_eligible: "neutral",
  refunded: "success",
};

const day = (d: string | null) => (d ? formatDate(`${d}T06:00:00Z`) : "-");

/** Money still owed in a view: rupees and dollars apart, never one blended figure. */
function owed(t: { inrMinor: number; usdMinor: number }): string {
  const parts = [t.inrMinor > 0 || t.usdMinor === 0 ? formatMoney(t.inrMinor, "INR", { zeroLabel: "₹0" }) : "", t.usdMinor > 0 ? formatMoney(t.usdMinor, "USD") : ""].filter(Boolean);
  return parts.join(" + ");
}

/**
 * The Guarantee refunds tab: every student who paid the activation fee and whose AI score is live, with the one
 * guaranteeRefund answer (window, refund date, status, amount). Tiles, list and CSV read the same rows through rowsInView,
 * so a tile's count is the list it opens. Filters live in the URL.
 */
export function GuaranteeTab({ rows, notStarted, params, mayRefund, now }: { rows: GuaranteeRefundRow[]; notStarted: number; params: Record<string, string>; mayRefund: boolean; now: Date }) {
  const view = (GUARANTEE_VIEWS as readonly string[]).includes(params.view ?? "") ? (params.view as GuaranteeView) : "";
  const words = (params.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = rowsInView(rows, view, now).filter((r) => words.every((w) => `${r.name} ${r.email}`.toLowerCase().includes(w)));
  const totals = guaranteeTotals(rows, now);
  const req = parsePageRequest(params);
  const pages = Math.max(1, Math.ceil(filtered.length / req.perPage));
  const page = Math.min(req.page, pages);
  const shown = filtered.slice((page - 1) * req.perPage, page * req.perPage);
  const link = (v: GuaranteeView) => `/admin/refunds?tab=guarantee&view=${v}`;
  const none = <span className="text-text-subtle">—</span>;

  const columns: Column<GuaranteeRefundRow>[] = [
    {
      header: "Student",
      cell: (r) => <IdentityCell name={r.name} id={r.internId} href={`/admin/interns/${r.internId}`} sub={r.email} size="sm" className="max-w-56" />,
    },
    { header: "Paid", numeric: true, cell: (r) => <span className="whitespace-nowrap">{formatMoney(r.paid.amountMinor, r.paid.currency, { zeroLabel: false })}</span> },
    { header: "Window starts", cell: (r) => <span className="nums whitespace-nowrap">{day(r.result.windowStart)}</span> },
    { header: "Refund date", cell: (r) => (r.result.status === "not_eligible" ? none : <span className="nums whitespace-nowrap">{day(r.result.eligibleOn)}</span>) },
    { header: "Status", cell: (r) => <StatusBadge tone={TONE[r.result.status]} label={GUARANTEE_REFUND_LABEL[r.result.status]} /> },
    { header: "What to expect", cell: (r) => <span className="block max-w-72 text-pretty text-[0.8125rem] text-text-subtle">{r.result.text}</span> },
    {
      header: <span className="sr-only">Action</span>,
      pin: "end",
      className: "text-right",
      cell: (r) => {
        if (r.result.canRefund && mayRefund && r.target) {
          return <GuaranteeRefundButton internId={r.internId} name={r.name} amountMinor={r.result.amountMinor} currency={r.result.currency} />;
        }
        if (r.result.canRefund && mayRefund) return <span className="text-xs text-text-subtle">Not paid through Razorpay</span>;
        if ((r.result.status === "due" || r.result.status === "overdue") && !r.result.canRefund) {
          return <a href="/admin/refunds" className="text-xs font-medium text-brand-700 underline-offset-2 hover:underline">Refund started</a>;
        }
        return null;
      },
    },
  ];

  return (
    <div className="space-y-[var(--admin-gap)] lg:space-y-6">
      <StatGrid cols={4}>
        {GUARANTEE_VIEWS.map((v) => (
          <StatCard
            key={v}
            fit
            label={GUARANTEE_VIEW_LABEL[v]}
            value={formatNumber(totals[v].count)}
            hint={v === "not_eligible" ? "Nothing owed to them" : v === "refunded" ? "Sent back to the student" : `${owed(totals[v])} to refund`}
            tone={v === "due" && totals[v].count > 0 ? "warning" : "neutral"}
            href={link(v)}
          />
        ))}
      </StatGrid>
      <DataTable
        basePath="/admin/refunds"
        params={params}
        page={page}
        pages={pages}
        total={filtered.length}
        perPage={req.perPage}
        rows={shown}
        rowKey={(r) => r.internId}
        columns={columns}
        density="compact"
        noun="students"
        caption="Guarantee refunds"
        searchPlaceholder="Search name or email…"
        filters={[{ key: "view", label: "Show", allLabel: "Everyone", options: GUARANTEE_VIEWS.map((v) => ({ value: v, label: GUARANTEE_VIEW_LABEL[v] })) }]}
        extraControls={<GuaranteeCsvButton rows={filtered} />}
        footer={notStarted > 0 ? <span className="text-xs text-text-subtle">{formatNumber(notStarted)} paid {notStarted === 1 ? "student has" : "students have"} no live AI score yet, so their window has not started.</span> : undefined}
        empty={{ title: "No students here yet", body: "Students appear when they have paid and their AI interview score is live." }}
      />
    </div>
  );
}
