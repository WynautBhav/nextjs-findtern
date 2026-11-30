"use client";

import { usePathname } from "next/navigation";

import { SegmentToggle, type Segment } from "@/components/admin/pipeline-toggle";

/**
 * The toggle at the top of a combined sidebar item's pages (CGPA checks | Meeting reviews, Companies | Projects, …).
 * The layout passes each section already cut to the views this admin may open, with their counts; this only picks the
 * section the current address belongs to (exact match, so record pages get none). See lib/admin/nav-sections.ts.
 */
export type ToggleSection = { key: string; label: string; views: (Segment & { paths: readonly string[] })[] };

export function SectionToggle({ sections }: { sections: ToggleSection[] }) {
  const pathname = usePathname();
  for (const section of sections) {
    const active = section.views.find((v) => v.paths.includes(pathname));
    if (active) return <SegmentToggle label={section.label} active={active.key} segments={section.views} className="mb-5" />;
  }
  return null;
}
