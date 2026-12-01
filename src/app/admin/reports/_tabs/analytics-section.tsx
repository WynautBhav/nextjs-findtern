import { AdminLoadError, Panel } from "@/components/admin/panel";
import { analyticsFor } from "@/lib/admin/reports/analytics-for";
import { reportHref } from "@/lib/admin/reports/href";

import type { TabProps } from "./types";

/** The window's hiring analytics, or null when the load failed (each section then shows `AnalyticsError` in its own place). */
export async function analyticsOrNull(w: TabProps["window"]) {
  try {
    return await analyticsFor(w);
  } catch (error) {
    console.error("[admin/reports] analytics load failed", error);
    return null;
  }
}

export function AnalyticsError({ params, what }: { params: Record<string, string>; what: string }) {
  return (
    <Panel>
      <AdminLoadError what={what} retryHref={reportHref(params, {})} />
    </Panel>
  );
}

/** "all time", "this month", "last 30 days": the window's name inside a sentence. */
export const windowWord = (w: TabProps["window"]) => (w.kind === "all" ? "all time" : w.label.toLowerCase());
