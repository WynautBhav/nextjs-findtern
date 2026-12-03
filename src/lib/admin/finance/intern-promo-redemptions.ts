import { INR_PER_USD } from "../../currency.ts";
import { toneForStatus } from "../status-tone.ts";
import type { DataSet } from "../../../components/admin/finance/smart-table.tsx";

/**
 * The pop-up behind a promo code's "Seats filled" (owner spec, 3 Dec 2026), pure: one redemption per row with only what the
 * admin needs to see (who, college, when, the payment's status, the discount), as the DataSet the shared pop-up renders.
 */
export type PromoRedemption = {
  /** The redeeming account's id: unique per row. */
  id: string;
  who: string | null;
  email: string | null;
  phone?: string | null;
  college: string | null;
  redeemedAt: Date | string | null;
  /** The payment row's status; null when the order left no payment row (a free order). */
  paymentStatus: string | null;
  /** In `currency` minor units. */
  discountMinor: number;
  currency: "INR" | "USD";
};

const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");

/** `usedCount`: the code's Seats filled figure; when it is higher than the rows (uses counted with no usage row, e.g. imported data), the note says so, so the pop-up never silently disagrees with its card. */
export function redemptionsDataSet(code: string, rows: readonly PromoRedemption[], usedCount?: number): DataSet {
  const unnamed = usedCount !== undefined ? usedCount - rows.length : 0;
  return {
    title: `Who used ${code}`,
    columns: [
      { key: "who", header: "Name", fixed: true },
      { key: "email", header: "Email" },
      { key: "phone", header: "Phone" },
      { key: "college", header: "College" },
      { key: "redeemedAt", header: "Redeemed", kind: "date" },
      { key: "payment", header: "Payment", kind: "badge" },
      { key: "discount", header: "Discount given", kind: "money" },
    ],
    rows: rows.map((r) => ({
      id: r.id,
      who: r.who || r.email,
      email: r.email,
      phone: r.phone ?? null,
      college: r.college,
      redeemedAt: r.redeemedAt ? new Date(r.redeemedAt).toISOString() : null,
      payment: r.paymentStatus ? { label: label(r.paymentStatus), tone: toneForStatus(r.paymentStatus) } : null,
      // A USD order's cents convert at the business rule of ₹100 per $1.
      discount: r.currency === "USD" ? r.discountMinor * INR_PER_USD : r.discountMinor,
    })),
    initialSort: [{ key: "redeemedAt", dir: "desc" }],
    description: usedCount !== undefined ? `${usedCount} ${usedCount === 1 ? "seat" : "seats"} filled.` : undefined,
    note: unnamed > 0 ? `${unnamed} of the ${usedCount} seats filled have no redemption record (counted before records were kept), so they cannot be listed by name.` : rows.length ? undefined : "No one has used this code yet.",
  };
}
