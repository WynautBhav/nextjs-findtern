/**
 * Sidebar items that stand for several pages, switched by a toggle at the top of the page (owner decision 30 Nov 2026).
 * Each view keeps its own address, so old links, bookmarks and notifications open the combined page with the right
 * view active, and nothing inside a page changes. Only the exact addresses below get the toggle: a record page
 * (/admin/companies/<id>) does not.
 */

/** The four legal texts: one "Legal texts" view, with LegalTabs between them on the pages. */
export const LEGAL_PAGES = [
  { key: "/admin/cms/terms", label: "Website terms" },
  { key: "/admin/companies/terms", label: "Company terms" },
  { key: "/admin/interns/terms", label: "Intern terms" },
  { key: "/admin/interns/non-disclosure", label: "Intern NDA" },
] as const;

/** One view of a section. `paths[0]` is where it opens; the rest also show it as active. */
export type SectionView = { key: string; label: string; paths: readonly string[] };
export type NavSection = { key: string; label: string; views: readonly SectionView[] };

const view = (href: string, label: string): SectionView => ({ key: href, label, paths: [href] });

export const NAV_SECTIONS: readonly NavSection[] = [
  { key: "reviews", label: "CGPA & meeting reviews", views: [view("/admin/cgpa-verifications", "CGPA checks"), view("/admin/meeting-reviews", "Meeting reviews")] },
  { key: "companies", label: "Companies", views: [view("/admin/companies", "Companies"), view("/admin/projects", "Projects")] },
  {
    key: "cms",
    label: "Website CMS",
    views: [view("/admin/cms", "Website content"), view("/admin/settings", "Pricing & fees"), { key: "legal", label: "Legal texts", paths: LEGAL_PAGES.map((l) => l.key) }],
  },
  {
    key: "messages",
    label: "Messages",
    views: [view("/admin/messages", "Messages"), view("/admin/notifications", "Send notification"), view("/admin/notification-history", "Notification history")],
  },
  { key: "settings", label: "Settings", views: [view("/admin/roles", "Roles & access"), view("/admin/audit-log", "Audit log")] },
];

/** The section and view an address belongs to (exact match), or null. */
export function sectionAt(sections: readonly NavSection[], pathname: string): { section: NavSection; view: SectionView } | null {
  for (const section of sections) {
    const v = section.views.find((x) => x.paths.includes(pathname));
    if (v) return { section, view: v };
  }
  return null;
}

export type AllowedView = SectionView & { href: string };

/**
 * The views this admin may open (each page's own permission rule), each linking to its first openable path, and the
 * section's link (its first allowed view). Null when none is allowed, so the sidebar item is hidden.
 */
export function allowedSection(section: NavSection, canOpen: (href: string) => boolean): { href: string; views: AllowedView[] } | null {
  const views = section.views.flatMap((v) => {
    const paths = v.paths.filter(canOpen);
    return paths.length ? [{ ...v, paths, href: paths[0] }] : [];
  });
  return views.length ? { href: views[0].href, views } : null;
}
