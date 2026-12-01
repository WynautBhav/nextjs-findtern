import { Suspense } from "react";

import { SectionSkeleton } from "@/components/admin/reports/skeletons";

import type { TabProps } from "../types";
import ApplicationStatus from "./application-status";
import Companies from "./companies";
import Projects from "./projects";
import Skills from "./skills";
import Summary from "./summary";
import CompanyTiles from "./tiles";
import TopCompanies from "./top-companies";

/**
 * Companies tab, in the old report's order: the three tiles, Top Performing Companies, Application Status. After those,
 * what only this app has: employer figures, project lifecycle, the per-company table and skills. Each section runs its
 * own few queries behind its own Suspense boundary.
 */
export default function CompaniesTab(props: TabProps) {
  return (
    <>
      <Suspense fallback={<SectionSkeleton label="Loading company tiles" strip />}>
        <CompanyTiles {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading top companies" height="h-96" />}>
        <TopCompanies {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading application status" />}>
        <ApplicationStatus {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading employer figures" strip />}>
        <Summary {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading projects" />}>
        <Projects {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading companies" height="h-96" />}>
        <Companies {...props} />
      </Suspense>
      <Suspense fallback={<SectionSkeleton label="Loading skills in demand" />}>
        <Skills />
      </Suspense>
    </>
  );
}
