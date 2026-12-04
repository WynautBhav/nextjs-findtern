"use client";

import { X } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { PersonLine } from "@/components/admin/person-line";
import { StatusBadge } from "@/components/admin/status-badge";
import { DialogClose } from "@/components/ui/dialog";
import { approvedTotals, dayLabel, SHEET_CSV_COLUMNS, sheetCsvRows, sheetTotals, type SheetPerson, type SheetView } from "@/lib/admin/finance/stipend-sheets";
import { formatDate } from "@/lib/format";

const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(/\bSept\b/, "Sep");
const periodText = (s: SheetView) => `${formatDate(s.start)} – ${formatDate(s.end)}`;

/**
 * The second window beside Log a payment: the student's timesheets, every period with each day's status and hours.
 * It sits inside the payment dialog's content (one focus trap, one Escape), after the payment window in tab order.
 */
/** `openId`: only that sheet starts open, marked, and scrolled to (the Employers Stipend tab's Timesheet entry); the rest fold. */
export function StipendSheetsWindow({ person, sheets, closeLabel = "Close both windows", openId, openLabel }: { person: SheetPerson; sheets: SheetView[]; closeLabel?: string; openId?: string; openLabel?: string }) {
  const approved = approvedTotals(sheets);
  return (
    <section aria-label={`Timesheets of ${person.name}`} className="relative flex w-full min-w-0 flex-col rounded-lg border bg-background shadow-lg xl:sticky xl:top-0 xl:max-h-[calc(100dvh-3rem)] xl:flex-1">
      <header className="flex items-start justify-between gap-3 border-b border-[color:var(--admin-rule)] p-5 pb-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-none">Timesheets</h2>
          <PersonLine name={person.name} email={person.email} phone={person.phone} className="mt-2 text-sm" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DialogExport name={`timesheets-${person.name}`} rows={sheetCsvRows(person, sheets)} columns={SHEET_CSV_COLUMNS} />
          <DialogClose className="grid size-9 place-items-center rounded-md text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden touch:size-11">
            <X aria-hidden className="size-4" />
            <span className="sr-only">{closeLabel}</span>
          </DialogClose>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        <p className="nums py-3 text-sm text-text-subtle tabular-nums">
          Approved so far: <span className="font-medium text-foreground">{approved.present} {approved.present === 1 ? "day" : "days"}</span> · <span className="font-medium text-foreground">{approved.hours} h</span> across {approved.sheets} {approved.sheets === 1 ? "sheet" : "sheets"}
        </p>
        {sheets.length === 0 ? (
          <p className="rounded-md bg-[color:var(--admin-panel-2)] px-3 py-6 text-center text-sm text-text-subtle">No timesheet has been opened for this internship yet.</p>
        ) : (
          <div className="space-y-3">
            {sheets.map((s) => {
              const t = sheetTotals(s.days);
              return (
                <details
                  key={s.id}
                  open={!openId || s.id === openId}
                  ref={s.id === openId ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                  className={s.id === openId ? "group rounded-md border border-success/50 bg-success/5" : "group rounded-md border border-[color:var(--admin-rule)]"}
                >
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                    <span className="nums font-medium tabular-nums">{periodText(s)}</span>
                    <StatusBadge value={s.status} />
                    {s.id === openId && openLabel ? <span className="text-xs font-medium text-success">{openLabel}</span> : null}
                    <span className="nums ml-auto text-xs text-text-subtle tabular-nums">
                      {t.present} present · {t.absent} absent · {t.off} off{t.unfilled ? ` · ${t.unfilled} not filled` : ""} · <span className="font-medium text-foreground">{t.hours} h</span>
                    </span>
                  </summary>
                  <table className="w-full border-t border-[color:var(--admin-rule)] text-xs">
                    <caption className="sr-only">Days of {periodText(s)}</caption>
                    <thead className="text-left text-text-subtle">
                      <tr>
                        <th scope="col" className="px-3 py-1.5 font-normal">Date</th>
                        <th scope="col" className="px-3 py-1.5 font-normal">Day status</th>
                        <th scope="col" className="px-3 py-1.5 text-right font-normal">Hours</th>
                        <th scope="col" className="px-3 py-1.5 font-normal">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.days.map((d) => (
                        <tr key={d.date} className="border-t border-[color:var(--admin-rule)]">
                          <td className="nums whitespace-nowrap px-3 py-1.5 tabular-nums">{dayText(d.date)}</td>
                          <td className={d.status ? "px-3 py-1.5" : "px-3 py-1.5 text-text-subtle"}>{dayLabel(d.status)}</td>
                          <td className="nums px-3 py-1.5 text-right tabular-nums">{d.hours || <span className="text-text-subtle">—</span>}</td>
                          <td className="max-w-[9rem] truncate px-3 py-1.5 text-text-subtle sm:max-w-[14rem]" title={d.note || undefined}>{d.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
