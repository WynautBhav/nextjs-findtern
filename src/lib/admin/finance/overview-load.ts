import { loadEmployerPayments } from "./employers-load";
import { loadCollected, loadPayoutTotals, loadReceivables, loadReceiptBuckets, loadRefundedWithin } from "@/lib/admin/receivables-load";
import { loadQueueCounts } from "@/lib/admin/queue-counts";
import { loadGuaranteeRefunds } from "@/lib/admin/guarantee-refunds-load";
import { loadCompletionBonuses } from "@/lib/admin/completion-bonus-list";
import { loadCollegeOrders } from "@/lib/admin/college-orders-load";
import { loadGstRows } from "@/lib/admin/reports/finance-load";
import { shapeGst } from "@/lib/admin/reports/finance";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import type { FinanceOverview } from "./contract";
import { assembleOverview } from "./overview";

/**
 * The Finance overview for the admin landing page. Every figure comes from a loader another screen already uses (see
 * overview.ts for which), so the overview cannot disagree with the list its link opens. A failed load throws: the page
 * shows its error state rather than a partial overview. Queue counts that fail on their own are left out of the alerts.
 *
 * shortcut: the receivables ledger is read whole (as Billing's All tab does) for employer dues, payers and monthly money
 * out; move those to SQL aggregates if it gets slow.
 */
export async function loadFinanceOverview(now: Date = new Date()): Promise<FinanceOverview> {
  const [collected, refunded, payouts, gstRows, subs, guarantee, bonusRows, collegeOrderRows, receiptsInr, receiptsUsd, ledger, queue, pendingPayments] = await Promise.all([
    loadCollected(),
    loadRefundedWithin(),
    loadPayoutTotals(),
    loadGstRows({ since: null, until: null }),
    loadSubscriptionRows(now),
    loadGuaranteeRefunds({ now }),
    loadCompletionBonuses(),
    loadCollegeOrders(),
    loadReceiptBuckets("month", 12, now),
    loadReceiptBuckets("month", 12, now, "USD"),
    loadReceivables({ since: null, until: null }, { receivables: "both", payables: "both" }),
    loadQueueCounts({ payouts: true, candidates: false, pipeline: false, collegePayouts: true, surplus: true }),
    // Employer dues and the offers waiting on payment are the list both link to (Employers > Hiring payments > Pending),
    // read by the same loader, so the card, the alert and the list are one number.
    loadEmployerPayments({ status: "pending" }),
  ]);

  const payers = (currency: string) => new Set(ledger.receivables.filter((r) => r.source === "company" && r.status === "received" && r.currency === currency).map((r) => r.companyName)).size;

  return assembleOverview({
    now,
    received: { employer: collected.employer, intern: collected.intern, college: collected.college },
    refunded,
    paidOut: { intern: payouts.internPaidOut, college: payouts.collegePaidOut },
    employerDue: pendingPayments.summary.pending,
    employerPayers: { inr: payers("INR"), usd: payers("USD") },
    gst: shapeGst(gstRows).totals,
    proRevenue: subs.summary.revenue,
    counts: { payoutsDue: queue.payouts, collegeRequests: queue.collegePayouts, surplus: queue.surplus, offersAwaitingPayment: pendingPayments.summary.counts.pending },
    guaranteeRows: guarantee.rows,
    bonusRows,
    subscriptionRows: subs.rows,
    collegeOrderRows,
    receiptsInr,
    receiptsUsd,
    // Money out by day: every paid payable (stipends, bonuses, college withdrawals) and every employer refund, in ₹ at the fixed rate.
    outRows: [...ledger.payables.filter((r) => r.status === "paid"), ...ledger.refunds].map((r) => ({ date: r.date, inrMinor: r.inrMinor })),
  });
}
