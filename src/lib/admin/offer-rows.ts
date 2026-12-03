import { formatDate, formatMoney } from "../format.ts";
import { parseOffer, WEEKLY_SCHEDULES } from "../offer.ts";

export type OfferRow = { label: string; text: string; mono?: boolean; capitalize?: boolean };

/**
 * The label/value rows of an offer, in the order the admin offer summary prints them. The summary renders from this
 * and the pop-ups' Export button writes it, so the screen and the CSV cannot differ.
 */
export function offerRows(offerDetails: unknown, currency: string | null): OfferRow[] {
  const offer = parseOffer(offerDetails, currency);
  const raw = (offerDetails && typeof offerDetails === "object" ? offerDetails : {}) as Record<string, unknown>;
  const money = (minor: number | null) => (minor == null ? "-" : formatMoney(minor, offer.currency, { zeroLabel: false }));
  const office = Number(raw.wfoDays);
  const home = Number(raw.wfhDays);

  if (offer.fullTime) {
    const ft = offer.fullTime;
    return [
      { label: "Offer", text: "Full-time" },
      { label: "Role", text: offer.roleTitle || "-" },
      { label: "Annual CTC", text: money(ft.annualCtcMinor), mono: true },
      { label: "Work mode", text: ft.jobMode || offer.mode || "-", capitalize: true },
      { label: "Location", text: ft.location || offer.location || "-" },
      { label: "Joining", text: formatDate(ft.startDate || offer.startDate) },
      { label: "Hours", text: ft.shiftFrom && ft.shiftTo ? `${ft.shiftFrom} to ${ft.shiftTo}` : "-" },
      { label: "Timezone", text: ft.timezone || offer.timezone || "-" },
    ];
  }
  return [
    { label: "Offer", text: `Internship · ${offer.months} month${offer.months === 1 ? "" : "s"}` },
    { label: "Role", text: offer.roleTitle || "-" },
    { label: "Work mode", text: `${offer.mode || "-"}${offer.mode === "hybrid" && Number.isFinite(office) && Number.isFinite(home) ? ` · ${office} office / ${home} home days` : ""}`, capitalize: true },
    { label: "Location", text: offer.location || "-" },
    { label: "Start date", text: formatDate(offer.startDate) },
    { label: "Monthly", text: money(offer.monthlyMinor), mono: true },
    { label: "Total (as quoted)", text: money(offer.totalMinor), mono: true },
    { label: "Hourly rate", text: money(offer.hourlyRateMinor), mono: true },
    { label: "Hiring fee (as quoted)", text: money(offer.perHireMinor), mono: true },
    { label: "Hours a month", text: String(offer.monthlyHours || "-"), mono: true },
    { label: "Working week", text: WEEKLY_SCHEDULES[offer.weeklySchedule].label },
    { label: "Shift", text: offer.shiftFrom && offer.shiftTo ? `${offer.shiftFrom} to ${offer.shiftTo}` : offer.shiftFrom || "-" },
    { label: "Timezone", text: offer.timezone || "-" },
    { label: "Laptop", text: offer.laptop || "-", capitalize: true },
    { label: "Paid leave a month", text: String(offer.paidLeavesPerMonth), mono: true },
  ];
}

/** `offerRows` plus the two free-text blocks the summary prints under it (the job description as plain text). */
export function offerExportRows(offerDetails: unknown, currency: string | null): { field: string; value: string }[] {
  const offer = parseOffer(offerDetails, currency);
  const rows = offerRows(offerDetails, currency).map((r) => ({ field: r.label, value: r.text }));
  if (offer.jd) rows.push({ field: "Job description", value: offer.jd.replace(/<\/(p|li|ul|ol|div|h\d)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n{2,}/g, "\n").trim() });
  if (offer.additionalInfo) rows.push({ field: "What the intern will learn", value: offer.additionalInfo });
  return rows;
}
