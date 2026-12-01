import { formatMoney } from "@/lib/format";
import type { CollegeMoneySummary } from "@/lib/admin/college-orders";

const inr = (n: number) => formatMoney(n, "INR", { zeroLabel: false });

/** What this college has paid Findtern and what it has bought: the same five numbers as Billing > College (collegeMoneySummary). */
export function CollegeMoneyStrip({ money }: { money: CollegeMoneySummary }) {
  const items: [string, string][] = [
    ["Paid to Findtern", inr(money.paidMinor)],
    ["Seats bought", money.seatsBought.toLocaleString("en-IN")],
    ["Seats issued", money.seatsIssued.toLocaleString("en-IN")],
    ["Seats redeemed", money.seatsRedeemed.toLocaleString("en-IN")],
    ["Pending payment", inr(money.pendingMinor)],
  ];
  return (
    <dl aria-label="Money with Findtern" className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-text-subtle">{label}</dt>
          <dd className="nums text-xl font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
