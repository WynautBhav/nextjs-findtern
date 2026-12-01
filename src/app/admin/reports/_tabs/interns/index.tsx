import { Suspense } from "react";

import { SectionSkeleton } from "@/components/admin/reports/skeletons";

import type { TabProps } from "../types";
import Education from "./education";
import Geography from "./geography";
import HiredInterns from "./hired";
import Skills from "./skills";
import Summary from "./summary";
import InternTable from "./table";
import InternTiles from "./tiles";
import TopCandidates from "./top-candidates";

/**
 * Interns tab, in the old report's order: the four tiles, Hired Interns, Geographic Distribution. After those, what
 * only this app has: intern figures and funnel, education, skills, top candidates and the full intern table.
 * Each section runs its own few queries behind its own Suspense boundary.
 */
export default function InternsTab(props: TabProps) {
  return (
    <>
      <Suspense fallback={<SectionSkeleton label="Loading intern tiles" strip />}>
        <InternTiles {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading hired interns" height="h-96" />}>
        <HiredInterns {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading cities" />}>
        <Geography {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading intern figures" strip />}>
        <Summary {...props} />
      </Suspense>
      <div className="grid gap-5 lg:gap-6 xl:grid-cols-2">
        <Suspense fallback={<SectionSkeleton label="Loading education" />}>
          <Education />
        </Suspense>
        <Suspense fallback={<SectionSkeleton label="Loading skills" />}>
          <Skills />
        </Suspense>
      </div>
      <Suspense fallback={<SectionSkeleton label="Loading top candidates" />}>
        <TopCandidates {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading interns" height="h-96" />}>
        <InternTable {...props} />
      </Suspense>
    </>
  );
}
