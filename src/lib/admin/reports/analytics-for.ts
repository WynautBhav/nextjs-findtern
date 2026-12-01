import { cache } from "react";

import { loadAnalytics } from "@/lib/admin/analytics-load";
import type { ReportWindow } from "@/lib/admin/reports/window";

/** The hiring analytics for the tab's window, once per request (React `cache`, keyed by the window object): the top tiles and every tab section read the same load. */
export const analyticsFor = cache((w: ReportWindow) => loadAnalytics({ since: w.since, until: w.until }));
