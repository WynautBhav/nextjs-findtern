import Link from "next/link";

import { BAND_LABEL } from "@/lib/college/balance";
import type { CollegeBalanceView } from "@/lib/college/balance-read";
import { formatDate, formatMoney } from "@/lib/format";

const inr = (n: number) => formatMoney(n, "INR", { zeroLabel: false });
const signed = (n: number) => (n < 0 ? `−${inr(-n)}` : inr(n));

/**
 * One college's completion-bonus ledger: what it earned, what left (withdrawn, rolled over), the balance, what it owes
 * Findtern for unpaid orders, the net, and every completed intern with the bonus they earned, a page at a time.
 * Used by the admin college page and the college's own earnings page, so both show the same numbers (collegeBalance).
 */
export function BonusLedger({ balance, pageHref }: { balance: CollegeBalanceView; pageHref: (page: number) => string }) {
  const b = balance;
  const cells: [string, string, boolean][] = [
    ["Earned from completions", inr(b.accruedMinor), false],
    ["Withdrawn", inr(b.withdrawnMinor), false],
    ["Rolled over to orders", inr(b.rolledOverMinor), false],
    ["Balance", inr(b.netMinor), true],
    ["Owed to Findtern for unpaid orders", inr(b.owesFindternMinor), false],
    ["Net after what is owed", signed(b.netAfterOwesMinor), true],
  ];
  return (
    <section className="space-y-4" aria-label="Completion bonus ledger">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3">
        {cells.map(([label, value, strong]) => (
          <div key={label}>
            <dt className="text-text-subtle">{label}</dt>
            <dd className={`nums ${strong ? "text-xl font-semibold" : "text-base font-medium"}`}>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-text-subtle">
        Balance = earned − withdrawn − rolled over{b.adjustmentMinor ? ` (${signed(b.adjustmentMinor)} of adjustments included)` : ""}. Net = balance − owed to Findtern.
        {b.rolloverCreditMinor > 0 ? ` ${inr(b.rolloverCreditMinor)} of the rolled-over amount is waiting for the next order.` : ""}
      </p>

      {b.internCount === 0 ? (
        <p className="py-6 text-sm text-text-subtle">No internship completed yet. Each completion by a verified student of this college adds a bonus here.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Completed internships and the bonus each earned</caption>
              <thead>
                <tr className="text-xs text-text-subtle">
                  <th scope="col" className="py-2 pr-4 font-medium">Student</th>
                  <th scope="col" className="hidden py-2 pr-4 font-medium sm:table-cell">Completed</th>
                  <th scope="col" className="hidden py-2 pr-4 font-medium md:table-cell">Score band</th>
                  <th scope="col" className="py-2 text-right font-medium">Bonus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-200/80">
                {b.interns.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-4">
                      <p className="font-medium">{r.name}</p>
                      <p className="text-xs text-text-subtle">
                        {r.role || "Internship"}
                        <span className="sm:hidden"> · {formatDate(r.completedAt)}</span>
                        <span className="md:hidden"> · Score {BAND_LABEL[r.bandId ?? ""] ?? "n/a"}</span>
                      </p>
                    </td>
                    <td className="nums hidden whitespace-nowrap py-2 pr-4 sm:table-cell">{formatDate(r.completedAt)}</td>
                    <td className="hidden whitespace-nowrap py-2 pr-4 md:table-cell">{BAND_LABEL[r.bandId ?? ""] ?? "n/a"}</td>
                    <td className="nums py-2 text-right font-medium">{inr(r.bonusMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {b.pages > 1 ? (
            <nav aria-label="Bonus ledger pages" className="flex items-center justify-between gap-3 text-sm">
              <span className="nums text-text-subtle">
                Page {b.page} of {b.pages} · {b.internCount.toLocaleString("en-IN")} completed
              </span>
              <span className="flex gap-2">
                {b.page > 1 ? <Link href={pageHref(b.page - 1)} scroll={false} className="inline-flex min-h-9 items-center rounded-full px-3 font-medium underline underline-offset-4 touch:min-h-11">Previous</Link> : null}
                {b.page < b.pages ? <Link href={pageHref(b.page + 1)} scroll={false} className="inline-flex min-h-9 items-center rounded-full px-3 font-medium underline underline-offset-4 touch:min-h-11">Next</Link> : null}
              </span>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}
