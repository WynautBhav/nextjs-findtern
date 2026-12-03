import { dayDetails } from "../../employer-timesheets.ts";
import type { CsvColumn } from "../csv.ts";

/**
 * One intern's timesheets as the Log a payment window shows them: every period, each day with its status and hours.
 * Pure, so the window and its CSV are built from one list (and a test can hold them to each other).
 */
export type DayView = { date: string; status: string; hours: number; note: string };
export type SheetView = { id: string; start: string; end: string; status: string; days: DayView[] };
export type SheetPerson = { name: string; email: string | null; phone: string | null };

type SheetRow = { id: string; periodStart: Date; periodEnd: Date; status: string; entries: unknown };

/** Oldest period first; each day goes through `dayDetails`, the one hours rule intern, employer and admin share. */
export function sheetViews(rows: readonly SheetRow[]): SheetView[] {
  return [...rows]
    .sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime())
    .map((r) => ({
      id: r.id,
      start: r.periodStart.toISOString().slice(0, 10),
      end: r.periodEnd.toISOString().slice(0, 10),
      status: r.status,
      days: dayDetails(r.entries, r.periodStart, r.periodEnd).map((d) => ({ date: d.date, status: d.status, hours: d.hours, note: d.note })),
    }));
}

export const dayLabel = (status: string) => status || "Not filled";

/** Counts and hours of one sheet. Only Present days carry hours (`dayHours`). */
export function sheetTotals(days: readonly DayView[]) {
  const count = (s: string) => days.filter((d) => d.status === s).length;
  return {
    present: count("Present"),
    absent: count("Absent"),
    off: days.filter((d) => d.status === "Fixed off" || d.status === "Holiday" || d.status === "Leave").length,
    unfilled: days.filter((d) => !d.status).length,
    hours: days.reduce((sum, d) => sum + d.hours, 0),
  };
}

/** What is approved so far across every sheet: the figures the payable month is worked out from. */
export function approvedTotals(sheets: readonly SheetView[]) {
  const approved = sheets.filter((s) => s.status === "approved");
  const days = approved.flatMap((s) => s.days);
  return { sheets: approved.length, present: sheetTotals(days).present, hours: sheetTotals(days).hours };
}

export type SheetCsvRow = { person: SheetPerson; sheet: SheetView; day: DayView };

/** One row per day on screen, in screen order, led by who the sheets belong to. */
export function sheetCsvRows(person: SheetPerson, sheets: readonly SheetView[]): SheetCsvRow[] {
  return sheets.flatMap((sheet) => sheet.days.map((day) => ({ person, sheet, day })));
}

export const SHEET_CSV_COLUMNS: CsvColumn<SheetCsvRow>[] = [
  { header: "Intern", value: (r) => r.person.name },
  { header: "Email", value: (r) => r.person.email ?? "" },
  { header: "Phone", value: (r) => r.person.phone ?? "" },
  { header: "Period start", value: (r) => r.sheet.start },
  { header: "Period end", value: (r) => r.sheet.end },
  { header: "Sheet status", value: (r) => r.sheet.status },
  { header: "Date", value: (r) => r.day.date },
  { header: "Day status", value: (r) => dayLabel(r.day.status) },
  { header: "Hours", value: (r) => r.day.hours },
  { header: "Note", value: (r) => r.day.note },
];
