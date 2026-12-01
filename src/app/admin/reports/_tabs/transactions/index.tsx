import { Suspense } from "react";

import { SectionSkeleton } from "@/components/admin/reports/skeletons";

import type { TabProps } from "../types";
import Cycle from "./cycle";
import Glance from "./glance";
import MoneyInOut from "./money-in-out";
import Trend from "./trend";

/**
 * Transactions tab, in the old report's order: Receivables, then Payables (inside Money in and out, with their filters).
 * After those, what only this app has: received by source, the cash flow, refunds, then the finance glance, the cycle
 * and the money trend. The glance and the cycle share one cached load (React `cache`); every section streams behind
 * its own Suspense boundary.
 */
export default function TransactionsTab(props: TabProps) {
  return (
    <>
      <Suspense fallback={<SectionSkeleton label="Loading money in and out" height="h-96" />}>
        <MoneyInOut {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading finance figures" strip />}>
        <Glance {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading the finance cycle" height="h-72" />}>
        <Cycle {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading the money trend" />}>
        <Trend {...props} />
      </Suspense>
    </>
  );
}
