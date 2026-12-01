import { Suspense } from "react";

import { SectionSkeleton } from "@/components/admin/reports/skeletons";

import type { TabProps } from "../types";
import ConversionFunnel from "./funnel";
import PerformanceMore from "./more";
import PerformanceTiles from "./tiles";

/**
 * Performance tab, in the old report's order: the four tiles, then the Conversion Funnel. After those, what only this app
 * has: employer behaviour, the rates and offers and hires by month. All of it is the hiring analytics, loaded once.
 */
export default function PerformanceTab(props: TabProps) {
  return (
    <>
      <Suspense fallback={<SectionSkeleton label="Loading performance tiles" strip />}>
        <PerformanceTiles {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading the conversion funnel" height="h-72" />}>
        <ConversionFunnel {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading performance details" height="h-72" />}>
        <PerformanceMore {...props} />
      </Suspense>
    </>
  );
}
