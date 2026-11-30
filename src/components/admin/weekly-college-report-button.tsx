"use client";

import { Download } from "lucide-react";

import { cn } from "@/lib/utils";

/** Downloads one college's weekly report (rows from weeklyReportRows) as CSV. Same file from the dashboard and the Colleges page. */
export function WeeklyCollegeReportButton({ name, rows, label = "Weekly college report", className }: { name: string; rows: (string | number)[][]; label?: string; className?: string }) {
  function download() {
    const blob = new Blob(["﻿" + rows.map((r) => r.join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `weekly-report-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <button
      type="button"
      onClick={download}
      aria-label={`${label}: ${name}`}
      className={cn(
        "inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full border border-ink-300 px-4 text-sm text-foreground transition-colors hover:border-ink-400 hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:h-11",
        className,
      )}
    >
      <Download className="size-4" aria-hidden />
      {label}
    </button>
  );
}
