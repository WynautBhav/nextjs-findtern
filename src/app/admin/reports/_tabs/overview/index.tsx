import { Suspense } from "react";

import { SectionSkeleton } from "@/components/admin/reports/skeletons";

import type { TabProps } from "../types";
import Conversion, { Acquisition } from "./conversion";
import { PayingSkills, RegionDemand, TopSkills } from "./demand";
import Expiries from "./expiries";
import GrowthFigures, { GrowthTrends } from "./growth";
import PlatformSummary from "./platform-summary";

/**
 * Overview tab, in the old report's order: Platform Growth Trends, Top Skills in Demand, Conversion Analytics,
 * Highest Paying Skills, Region Demand. After those, what only this app has: growth figures, where new interns
 * come from, expiries and the platform summary with its exports. Each section streams on its own.
 */
export default function OverviewTab(props: TabProps) {
  return (
    <>
      <Suspense fallback={<SectionSkeleton label="Loading platform growth trends" height="h-72" />}>
        <GrowthTrends {...props} />
      </Suspense>
      <div className="grid gap-5 lg:gap-6 xl:grid-cols-2">
        <Suspense fallback={<SectionSkeleton label="Loading skills in demand" />}>
          <TopSkills {...props} />
        </Suspense>
        <Suspense fallback={<SectionSkeleton label="Loading conversion analytics" />}>
          <Conversion {...props} />
        </Suspense>
        <Suspense fallback={<SectionSkeleton label="Loading the highest paying skills" />}>
          <PayingSkills {...props} />
        </Suspense>
        <Suspense fallback={<SectionSkeleton label="Loading region demand" />}>
          <RegionDemand {...props} />
        </Suspense>
      </div>
      <Suspense fallback={<SectionSkeleton label="Loading growth figures" strip />}>
        <GrowthFigures {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading where interns come from" />}>
        <Acquisition {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading expiries" height="h-56" />}>
        <Expiries {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading the platform summary" strip />}>
        <PlatformSummary {...props} />
      </Suspense>
    </>
  );
}
