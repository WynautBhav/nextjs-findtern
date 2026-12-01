import Link from "next/link";

import { AdminEmpty, Panel, PanelHeader } from "@/components/admin/panel";
import { StatCard } from "@/components/admin/stat-card";
import type { CompanyRefundTotal, EmployerRefundRow } from "@/lib/admin/employer-refunds";
import { formatDate, formatMoney } from "@/lib/format";

const inr = (minor: number) => formatMoney(minor, "INR", { zeroLabel: false });
const usd = (minor: number) => formatMoney(minor, "USD", { zeroLabel: false });

/**
 * Refunds > Employer refunds: what went back to companies, Razorpay and manual alike, from the same refund list the
 * company ledger, Reports and Orders read. ₹ and $ are never added together.
 */
export function EmployerRefundsView({ rows, byCompany, totals }: { rows: EmployerRefundRow[]; byCompany: CompanyRefundTotal[]; totals: { inrMinor: number; usdMinor: number } }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-[var(--admin-gap)] sm:grid-cols-3">
        <StatCard label="Refunded in ₹" value={inr(totals.inrMinor)} hint="Indian orders, GST included" fit />
        <StatCard label="Refunded in $" value={usd(totals.usdMinor)} hint="Orders billed in US dollars" fit />
        <StatCard label="Refunds" value={rows.length} hint={`${byCompany.length} ${byCompany.length === 1 ? "company" : "companies"}`} />
      </div>

      <Panel>
        <PanelHeader title="By company" description="Totals per company, in each order's own currency." />
        {byCompany.length === 0 ? (
          <AdminEmpty title="No employer refunds" body="Refunds recorded on employer orders appear here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Employer refunds by company</caption>
              <thead className="text-xs text-text-subtle">
                <tr>
                  <th scope="col" className="p-3 font-medium">Company</th>
                  <th scope="col" className="p-3 text-right font-medium">Refunds</th>
                  <th scope="col" className="p-3 text-right font-medium">₹</th>
                  <th scope="col" className="p-3 text-right font-medium">$</th>
                </tr>
              </thead>
              <tbody>
                {byCompany.map((c) => (
                  <tr key={c.employerId} className="border-t border-ink-200">
                    <td className="p-3">
                      <Link href={`/admin/companies/${c.employerId}?tab=payments`} className="font-medium text-brand-700 hover:underline">
                        {c.companyName}
                      </Link>
                    </td>
                    <td className="nums p-3 text-right">{c.count}</td>
                    <td className="nums p-3 text-right">{c.inrMinor > 0 ? inr(c.inrMinor) : "-"}</td>
                    <td className="nums p-3 text-right">{c.usdMinor > 0 ? usd(c.usdMinor) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {rows.length > 0 ? (
        <Panel>
          <PanelHeader title="Every refund" description="Newest first. Manual refunds carry the bank reference and the reason." />
          {/* Phone: one card per refund with every fact the table has. */}
          <ul className="divide-y divide-ink-200 lg:hidden">
            {rows.map((r) => (
              <li key={`${r.orderRowId}:${r.refundId}`} className="space-y-1 p-4 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-medium text-ink-900">{r.companyName}</span>
                  <span className="nums font-semibold text-ink-900">{formatMoney(r.amountMinor, r.currency, { zeroLabel: false })}</span>
                </div>
                <p className="text-text-subtle">
                  {r.at ? formatDate(r.at) : "-"} · {r.source === "manual" ? "Bank transfer" : "Razorpay"}
                  {r.reference ? ` · ${r.reference}` : ""}
                </p>
                <p className="nums truncate text-xs text-text-subtle" title={r.orderId}>
                  {r.orderId}
                </p>
                {r.reason ? <p className="[overflow-wrap:anywhere]">{r.reason}</p> : null}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Every employer refund</caption>
              <thead className="text-xs text-text-subtle">
                <tr>
                  <th scope="col" className="p-3 font-medium">Date</th>
                  <th scope="col" className="p-3 font-medium">Company</th>
                  <th scope="col" className="p-3 font-medium">Order</th>
                  <th scope="col" className="p-3 text-right font-medium">Amount</th>
                  <th scope="col" className="p-3 font-medium">How</th>
                  <th scope="col" className="p-3 font-medium">Reference</th>
                  <th scope="col" className="p-3 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.orderRowId}:${r.refundId}`} className="border-t border-ink-200 align-top">
                    <td className="nums p-3 whitespace-nowrap">{r.at ? formatDate(r.at) : "-"}</td>
                    <td className="p-3">{r.companyName}</td>
                    <td className="p-3">
                      <span className="nums block max-w-44 truncate text-xs text-ink-800" title={r.orderId}>
                        {r.orderId}
                      </span>
                    </td>
                    <td className="nums p-3 text-right font-semibold text-ink-900">{formatMoney(r.amountMinor, r.currency, { zeroLabel: false })}</td>
                    <td className="p-3">{r.source === "manual" ? "Bank transfer" : "Razorpay"}</td>
                    <td className="p-3 [overflow-wrap:anywhere]">{r.reference ?? "-"}</td>
                    <td className="p-3 [overflow-wrap:anywhere]">{r.reason ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
