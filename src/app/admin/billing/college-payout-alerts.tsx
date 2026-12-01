import Link from "next/link";

import { BAND_LABEL, payoutAlertText } from "@/lib/college/balance";
import { openPayoutAlerts, type PayoutAlert } from "@/lib/college/balance-read";
import { formatDate, formatMoney } from "@/lib/format";

const inr = (n: number) => formatMoney(n, "INR", { zeroLabel: false });

/**
 * Withdrawals colleges are waiting on, at the top of Billing (the rail's College payouts badge counts the same open
 * requests). Each one expands to the interns whose bonuses it is made of (payoutBreakdown: the lines sum to the amount)
 * and links to the college's Wallet, where Mark paid records the transfer. Nothing renders when nothing is waiting.
 */
export async function CollegePayoutAlerts() {
  let alerts: PayoutAlert[] = [];
  try {
    alerts = await openPayoutAlerts();
  } catch (error) {
    console.error("[admin/billing] college payout alerts failed", error);
  }
  if (alerts.length === 0) return null;
  return (
    <ul aria-label="College payouts waiting" className="space-y-3">
      {alerts.map((a) => (
        <li key={a.payoutId} className="rounded-[var(--radius-admin-card)] bg-warning-soft px-5 py-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p role="status" className="min-w-0 leading-relaxed text-foreground">
              <span aria-hidden className="mr-2.5 inline-block size-2 rounded-full bg-warning align-middle" />
              {payoutAlertText(a.collegeName, a.amountMinor)}
              <span className="text-text-subtle"> · asked {formatDate(a.requestedAt)}</span>
            </p>
            <Link href={`/admin/colleges/${a.collegeId}?tab=wallet`} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              Review and pay
            </Link>
          </div>
          <details className="mt-1">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium focus-visible:outline-2 focus-visible:outline-ring">See who it is for</summary>
            <table className="mt-1 w-full text-left">
              <caption className="sr-only">Interns behind this payout</caption>
              <thead>
                <tr className="text-xs text-text-subtle">
                  <th scope="col" className="py-1.5 pr-3 font-medium">Student</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium sm:table-cell">Completed</th>
                  <th scope="col" className="hidden py-1.5 pr-3 font-medium sm:table-cell">Score band</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Bonus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-200/60">
                {a.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="py-1.5 pr-3">{l.name}</td>
                    <td className="nums hidden whitespace-nowrap py-1.5 pr-3 sm:table-cell">{l.internId ? formatDate(l.completedAt) : "-"}</td>
                    <td className="hidden whitespace-nowrap py-1.5 pr-3 sm:table-cell">{l.internId ? (BAND_LABEL[l.bandId ?? ""] ?? "n/a") : "-"}</td>
                    <td className="nums py-1.5 text-right">
                      {inr(l.allocatedMinor)}
                      {l.allocatedMinor < l.bonusMinor && l.internId ? <span className="block text-xs text-text-subtle">of {inr(l.bonusMinor)}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <th scope="row" className="py-1.5 pr-3 text-left sm:hidden">Total</th>
                  <th scope="row" colSpan={3} className="hidden py-1.5 pr-3 text-left sm:table-cell">Total</th>
                  <td className="nums py-1.5 text-right">{inr(a.lines.reduce((n, l) => n + l.allocatedMinor, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </details>
        </li>
      ))}
    </ul>
  );
}
