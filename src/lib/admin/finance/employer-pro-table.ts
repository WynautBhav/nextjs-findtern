import type { SubscriptionRow } from "../../subscription/admin-list.ts";

/**
 * Billing › Employers › Findtern Pro (owner brief, 4 Dec 2026): the table's rules on their own. Pure: no DB, no React.
 * Three statuses: Active (running, "expiring" included), Expired, Revoked. GST is CGST + SGST (Rajasthan) or IGST; a dollar
 * order or a manual grant has none.
 */

export type ProStatus = "active" | "expired" | "revoked";
export const PRO_STATUSES: readonly ProStatus[] = ["active", "expired", "revoked"];
export const PRO_STATUS_LABEL: Record<ProStatus, string> = { active: "Active", expired: "Expired", revoked: "Revoked" };
export type ProGst = "cgst" | "igst" | "none";
export const PRO_GST_LABEL: Record<ProGst, string> = { cgst: "CGST + SGST", igst: "IGST", none: "No GST" };

export type ProTableRow = SubscriptionRow & { phone: string | null; /** The end date comes from a manual grant (Extend), not a payment. */ grantedEnd?: boolean };

/**
 * The money columns read the newest payment as it was charged, even after an Extend made the grant set the end date (the
 * shared row then leaves them empty). A company that never paid stays "Granted".
 */
export function withLastPayment<R extends SubscriptionRow>(r: R): R & { grantedEnd: boolean } {
  const p = r.lastPayment;
  const grantedEnd = r.source === "manual";
  if (!p) return { ...r, grantedEnd };
  return { ...r, grantedEnd, amountMinor: p.amountMinor, feeExGstMinor: p.exGstMinor, gstMinor: p.gstMinor, cgstMinor: p.cgstMinor, sgstMinor: p.sgstMinor, igstMinor: p.igstMinor, currency: p.currency };
}

export function proStatusOf(r: Pick<SubscriptionRow, "status" | "active" | "revokedAt">): ProStatus {
  if (r.status === "revoked" || r.revokedAt) return "revoked";
  return r.active || r.status === "active" || r.status === "expiring" ? "active" : "expired";
}

export function proGstOf(r: Pick<SubscriptionRow, "cgstMinor" | "sgstMinor" | "igstMinor">): ProGst {
  if ((r.igstMinor ?? 0) > 0) return "igst";
  if ((r.cgstMinor ?? 0) > 0 || (r.sgstMinor ?? 0) > 0) return "cgst";
  return "none";
}

/** Days left as the brief asks: "—" once revoked, "Expired" when past, else the count (0 on the last day). */
export function daysLeftLabel(r: Pick<SubscriptionRow, "status" | "active" | "revokedAt" | "daysLeft">): string {
  const s = proStatusOf(r);
  if (s === "revoked") return "—";
  if (s === "expired") return "Expired";
  return String(Math.max(0, r.daysLeft ?? 0));
}

export type ProFilters = { status: "" | ProStatus; currency: "" | "INR" | "USD"; gst: "" | ProGst; dateBy: "start" | "end"; from: string; to: string };
export const NO_PRO_FILTERS: ProFilters = { status: "", currency: "", gst: "", dateBy: "start", from: "", to: "" };

/** YYYY-MM-DD in India time, for the date filter. */
export const istDay = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10) : "");

export function filterPro<R extends ProTableRow>(rows: readonly R[], f: ProFilters): R[] {
  return rows.filter((r) => {
    if (f.status && proStatusOf(r) !== f.status) return false;
    if (f.currency && (r.currency ?? "INR").toUpperCase() !== f.currency) return false;
    if (f.gst && proGstOf(r) !== f.gst) return false;
    if (f.from || f.to) {
      const day = istDay(f.dateBy === "start" ? r.startedAt : r.endsAt);
      if (!day || (f.from && day < f.from) || (f.to && day > f.to)) return false;
    }
    return true;
  });
}

/** Per pill row, how many rows that pill would show with the other filters kept. */
export function proFacets(rows: readonly ProTableRow[], f: ProFilters) {
  const count = (over: Partial<ProFilters>) => filterPro(rows, { ...f, ...over }).length;
  return {
    status: { all: count({ status: "" }), ...Object.fromEntries(PRO_STATUSES.map((s) => [s, count({ status: s })])) } as Record<"all" | ProStatus, number>,
    currency: { all: count({ currency: "" }), INR: count({ currency: "INR" }), USD: count({ currency: "USD" }) },
    gst: { all: count({ gst: "" }), cgst: count({ gst: "cgst" }), igst: count({ gst: "igst" }), none: count({ gst: "none" }) } as Record<"all" | ProGst, number>,
  };
}

/** The day Extend counts its presets from: the current end when it is still ahead, else today. */
export function extendBase(endsAt: string | null, today: string): string {
  const end = istDay(endsAt);
  return end && end > today ? end : today;
}
