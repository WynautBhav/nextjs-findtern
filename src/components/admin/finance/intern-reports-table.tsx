import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { monthName, REPORT_HEADERS, REPORT_KEYS, reportFigure, type ReportRow } from "@/lib/admin/finance/intern-reports";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const inr = (minor: number) => formatMoney(minor, "INR", { decimals: 2, zeroLabel: false });
const EDGE = "first:pl-[var(--admin-pad-panel)] last:pr-[var(--admin-pad-panel)]";
/** Fees and net carry the ink; the GST and promo discount are notes on the fees, so they stay grey. */
const QUIET = new Set(["gst", "promo"]);

/** The month table: one row per India month, then the Total row; every figure to two decimals, a real zero printed as ₹0.00. Stacks into one block per month on a phone (the shared `data-stack` rule). */
export function InternReportsTable({ rows, total }: { rows: ReportRow[]; total: ReportRow }) {
  const all = [...rows, total];
  return (
    <div data-stack>
      <Table className="lg:min-w-[40rem]">
        <caption className="sr-only">Intern money by month, rupees</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {REPORT_KEYS.map((k) => (
              <TableHead key={k} scope="col" className={cn("h-11 whitespace-normal px-3 py-2.5 align-bottom text-[0.8125rem] font-medium text-text-subtle", EDGE, k !== "month" && "text-right")}>
                {REPORT_HEADERS[k]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {all.map((r) => {
            const isTotal = r.month === "total";
            return (
              <TableRow key={r.month} className={cn("border-[color:var(--admin-rule)] hover:bg-[color:var(--admin-panel-2)]", isTotal && "border-t border-t-[color:var(--admin-rule)] font-semibold")}>
                {REPORT_KEYS.map((k) =>
                  k === "month" ? (
                    <TableCell key={k} data-title="" className={cn("px-3 py-2.5 text-sm text-foreground", EDGE)}>
                      <span className="font-medium">{isTotal ? "Total" : monthName(r.month)}</span>
                    </TableCell>
                  ) : (
                    <TableCell key={k} data-label={REPORT_HEADERS[k]} className={cn("nums px-3 py-2.5 text-right text-sm tabular-nums", EDGE, QUIET.has(k) && !isTotal ? "text-text-subtle" : "text-foreground", k === "fees" || k === "net" ? "font-medium" : null)}>
                      {inr(reportFigure(r, k))}
                    </TableCell>
                  ),
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
