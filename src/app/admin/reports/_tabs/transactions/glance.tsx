import { StatStrip } from "@/components/admin/reports/stat-strip";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { statDelta } from "@/lib/admin/reports/growth";
import { financeFor } from "@/lib/admin/reports/finance-load";
import { formatMoney, formatNumber } from "@/lib/format";

import type { TabProps } from "../types";

/** A real minus sign glued to the figure, never a hyphen that can wrap off it. */
export const inr = (m: number) => formatMoney(m, "INR", { zeroLabel: "₹0" }).replace(/^[-–−]\s*/, "−");

/** Rupees and dollars side by side ("₹1,20,000 + $450"), never one summed figure. */
export const split = (m: Money) => formatMoneyTotal(m, "split").replace(/(^|\+ )[-–−]/g, "$1−");

/** Finance at a glance: what came in, what went back, what went out, in the period. */
export default async function Glance({ window: w }: TabProps) {
  const d = await financeFor(w);
  const f = d.figures;
  const label = w.kind === "all" ? "all time" : w.label.toLowerCase();
  const received = d.received.received;
  const net: Money = { inr: received.inr - f.refunded.inr, usd: received.usd - f.refunded.usd };
  const paidOut = d.payouts.stipend.paid.money;
  const gst = d.gst.totals;

  return (
    <div className="space-y-5 lg:space-y-6" data-rp="finance-glance">
      <StatStrip
        label="Finance at a glance"
        stats={[
          // The change vs the period before is read on rupees, the one currency every period has.
          { label: "Collected", value: split(received), note: `${label}: orders, activation fees and college seats, gross of refunds`, accent: true, ...statDelta(received.inr, d.receivedPrev ? d.receivedPrev.received.inr : null) },
          { label: "Net collected", value: split(net), note: `after ${split(f.refunded)} refunded`, negative: net.inr < 0 || net.usd < 0 },
          { label: "Employer orders", value: formatNumber(f.employer.orders.count), note: `${formatNumber(f.employer.collected.count)} collected for ${split(f.employer.collected.money)}` },
          { label: "Intern activation fees", value: formatNumber(f.intern.collected.count), note: `${split(f.intern.collected.money)} received${f.intern.notCollected.count ? ` · ${formatNumber(f.intern.notCollected.count)} not paid` : ""}` },
          { label: "Stipends paid to interns", value: split(paidOut), note: `${formatNumber(d.payouts.stipend.paid.count)} payouts · ${split(d.payouts.stipend.pending.money)} pending` },
          { label: "Refunds", value: split(f.refunded), note: "refunds dated in this period" },
        ]}
      />
      <StatStrip
        label="Adjustments and tax"
        stats={[
          { label: "Promo discounts given", value: split(f.discount.total), note: "on paid orders and fees, waived ones included" },
          { label: "Waived orders and fees", value: formatNumber(f.waived.count), note: `${formatNumber(f.waived.employer)} employer orders · ${formatNumber(f.waived.intern)} intern fees; not in collected` },
          { label: "GST collected", value: inr(gst.totalMinor), note: `${formatNumber(d.gst.rupeeCount)} rupee payments incl. college seats${d.gst.exportCount ? ` · ${formatNumber(d.gst.exportCount)} dollar exports with none` : ""}`, accent: true },
          { label: "CGST", value: inr(gst.cgstMinor), note: "buyer in Rajasthan, 9% half" },
          { label: "SGST", value: inr(gst.sgstMinor), note: "buyer in Rajasthan, 9% half" },
          { label: "IGST", value: inr(gst.igstMinor), note: "any other state, 18%" },
        ]}
      />
    </div>
  );
}
