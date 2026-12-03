"use client";

import { Download } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { downloadCsv, type CsvColumn } from "@/lib/admin/csv";
import { cn } from "@/lib/utils";

/**
 * The Export button every admin floating window with data carries: the CSV is built from the same `rows` and
 * `columns` the window renders, so the file and the screen cannot disagree. `name` becomes the file name.
 */
export function DialogExport<T>({ name, rows, columns, className }: { name: string; rows: readonly T[]; columns: CsvColumn<T>[]; className?: string }) {
  return (
    <button
      type="button"
      disabled={rows.length === 0}
      onClick={() => downloadCsv(name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "export", [...rows], columns)}
      className={cn(buttonClass({ variant: "outline", size: "sm" }), "gap-1.5", className)}
    >
      <Download aria-hidden className="size-4" />
      Export
      <span className="sr-only"> as CSV</span>
    </button>
  );
}
