import { LiveRefresh } from "@/components/app/live-refresh";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";
import {
  Table2,
  Building2,
  CircleUserRound,
  ClipboardCheck,
  CreditCard,
  FilePlus2,
  Globe,
  GraduationCap,
  LayoutDashboard,
  Mail,
  MessageSquare,
  Receipt,
  Send,
  Settings,
  Users,
  Video,
  Wallet,
} from "lucide-react";

import { CommandPalette } from "@/components/admin/command-palette";
import { SectionToggle, type ToggleSection } from "@/components/admin/section-toggle";
import { AdminShell, type AdminNavGroup, type AdminNavItem } from "@/components/admin/shell/admin-shell";
import { LEGAL_PAGES, NAV_SECTIONS, allowedSection } from "@/lib/admin/nav-sections";
import { ADMIN_THEME_COOKIE, parseAdminTheme } from "@/lib/admin/theme";
import { RAIL_COOKIE } from "@/lib/rail";
import { allows, requiredPermissions } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { badgeFor, settleCount } from "@/lib/admin/queue-badge";
import { pendingCgpaCount } from "@/lib/cgpa-verification-db";
import { pendingMeetingReviewsCount } from "@/lib/meetings/review-load";
import { loadQueueCounts } from "@/lib/admin/queue-counts";
import { adminFullName } from "@/lib/admin/admin-name";
import { SECTION_PATH } from "@/lib/admin/finance/contract";
import { financeBadges } from "@/lib/admin/finance/nav";

/**
 * The admin console is per-request (session-gated, live counts) and must
 * never prerender: without this, `next build` on hosts with no DATABASE_URL
 * tries to bake every admin screen and fails on the first query.
 */
export const dynamic = "force-dynamic";

/**
 * Sidebar groups (owner layout, 30 Nov 2026). Day-to-day work first, publishing second. An item with a `section`
 * stands for several pages with a toggle between them (lib/admin/nav-sections.ts): its link and its `also` paths come
 * from the views this admin may open. Settings sits in the footer, above Report a problem.
 */
type NavEntry = Omit<AdminNavItem, "href" | "label"> & ({ href: string; label: string; section?: never } | { section: string; href?: never; label?: never });
const NAV: { title: string; items: NavEntry[] }[] = [
  {
    title: "Overview",
    items: [
      { href: "/admin/dashboard", label: "Dashboard", icon: <LayoutDashboard /> },
      // One item, two views (Proposals | Meetings); /admin/meetings redirects to the Meetings view.
      { href: "/admin/proposal-tracker", label: "Pipeline", icon: <Send /> },
      { href: "/admin/ai-interviews", label: "AI interview & reports", icon: <Video />, also: ["/admin/interns/ai-reports"] },
      { href: "/admin/payouts", label: "Payouts", icon: <CreditCard /> },
    ],
  },
  {
    title: "People and work",
    items: [
      { href: "/admin/master-data", label: "Master data", icon: <Table2 /> },
      { href: "/admin/interns", label: "Candidates", icon: <Users /> },
      { section: "reviews", icon: <ClipboardCheck /> },
      { section: "companies", icon: <Building2 /> },
      { href: "/admin/colleges", label: "Colleges", icon: <GraduationCap /> },
    ],
  },
  {
    title: "Billing & payments",
    items: [
      // Owner sketches, 2 Dec 2026: Intern (seven tabs, Promo codes and Reports among them), Employers, College. The pages
      // where older work is done stay reachable from the palette, and their item lights up while one is open (`also`).
      { href: "/admin/finance", label: "Finance overview", icon: <Wallet />, also: ["/admin/billing", "/admin/transactions"] },
      { href: "/admin/finance/intern", label: "Intern", icon: <Receipt />, also: ["/admin/finance/candidates", "/admin/intern-invoices", "/admin/refunds", "/admin/promo-codes", "/admin/reports"] },
      { href: "/admin/finance/employers", label: "Employers", icon: <Building2 />, also: ["/admin/orders", "/admin/subscriptions"] },
      { href: "/admin/finance/colleges", label: "College", icon: <GraduationCap /> },
      { href: "/admin/finance/invoices", label: "Invoices & billing", icon: <FilePlus2 />, also: ["/admin/invoices", "/admin/employer-invoices"] },
    ],
  },
  {
    title: "Publishing",
    items: [
      { section: "cms", icon: <Globe /> },
      { section: "messages", icon: <MessageSquare /> },
      { href: "/admin/mails", label: "Mails", icon: <Mail /> },
    ],
  },
];
const FOOTER: NavEntry = { section: "settings", icon: <Settings /> };

/** href → label, for breadcrumbs: every sidebar page and every toggle view by its own name. */
const NAV_LABELS: Record<string, string> = {
  ...Object.fromEntries(NAV.flatMap((g) => g.items.flatMap((i) => (i.href ? [[i.href, i.label]] : [])))),
  ...Object.fromEntries(NAV_SECTIONS.flatMap((s) => s.views.map((v) => [v.paths[0], v.label]))),
  "/admin/settings": "Pricing and fees",
  "/admin/roles": "Roles and access",
  // Breadcrumbs name each legal text, not the one sidebar item.
  ...Object.fromEntries(LEGAL_PAGES.map((l) => [l.key, l.label])),
};

/** Pages with no sidebar item of their own, still in the Ctrl K search. */
const PALETTE_ONLY = [
  { href: "/admin/users", label: "Users", group: "People and work" },
  { href: "/admin/drive-overview", label: "Drive overview", group: "People and work" },
  // The Finance work pages behind the five sections: off the sidebar, still one search away.
  { href: "/admin/billing", label: "Billing", group: "Finance" },
  { href: "/admin/orders", label: "Orders", group: "Finance" },
  { href: "/admin/subscriptions", label: "Subscriptions", group: "Finance" },
  { href: "/admin/intern-invoices", label: "Intern invoices", group: "Finance" },
  { href: "/admin/employer-invoices", label: "Employer invoices", group: "Finance" },
  { href: "/admin/invoices", label: "Manual invoices", group: "Finance" },
  { href: "/admin/transactions", label: "Transactions", group: "Finance" },
  { href: "/admin/refunds", label: "Refunds", group: "Finance" },
];

/**
 * The Pipeline item's badge: offers waiting on payment plus meetings that need a link, the two "needs you" figures its
 * Proposals | Meetings toggle shows. A part this admin cannot see (or that failed to load) is null and left out.
 */
function pipelineBadge(payment: number | null, noLink: number | null): { count: number | null; note: string } {
  if (payment === null && noLink === null) return { count: null, note: "" };
  const parts = [payment === null ? null : `${payment} waiting on payment`, noLink === null ? null : `${noLink} need a meeting link`].filter(Boolean);
  return { count: (payment ?? 0) + (noLink ?? 0), note: `in all: ${parts.join(" · ")}` };
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/admin/login");

  const canOpen = (href: string) => allows(session.permissions, requiredPermissions(href));
  // Each section cut to the views this role may open; a section with none is not shown.
  const sections = new Map(NAV_SECTIONS.flatMap((s) => {
    const a = allowedSection(s, canOpen);
    return a ? [[s.key, { ...s, ...a }] as const] : [];
  }));

  const db = (() => {
    try {
      return getDb();
    } catch {
      return null;
    }
  })();
  const cookieStore = await cookies();

  // Every figure is read independently: a failed one is `null` and shows nothing, never 0.
  const [unreadMessages, adminName, queue, cgpaPending, meetingReviewsPending] = await Promise.all([
    canOpen("/admin/messages") && db
      ? settleCount(async () => {
          const [unread] = await db.select({ value: count() }).from(schema.contactMessages).where(eq(schema.contactMessages.isRead, false));
          return unread?.value ?? 0;
        })
      : null,
    // The name on the account menu is `admins.name`; the email's local part is the fallback.
    db && session.uid ? adminFullName(session.uid) : null,
    loadQueueCounts({
      payouts: canOpen("/admin/payouts"),
      candidates: canOpen("/admin/interns"),
      // Each part only for the view this admin may open (the page shows the same two figures on its toggle).
      pipeline: canOpen("/admin/proposal-tracker") && allows(session.permissions, ["interns:read"]),
      meetings: canOpen("/admin/proposal-tracker") && allows(session.permissions, requiredPermissions("/admin/meetings")),
      collegePayouts: canOpen("/admin/colleges"),
      renewals: canOpen("/admin/subscriptions"),
      surplus: canOpen("/admin/billing"),
    }),
    // Interns waiting for Findtern to check their CGPA; a failed read is 0 inside, so no badge rather than a broken rail.
    canOpen("/admin/cgpa-verifications") ? settleCount(pendingCgpaCount) : null,
    // Recorded meetings waiting for an admin to read the flags; unavailable is no badge, never 0.
    canOpen("/admin/meeting-reviews") ? settleCount(pendingMeetingReviewsCount) : null,
  ]);

  // The rail is the live queue: the badge on each page is the number the dashboard's "Needs you" list
  // counts for it (a combined item adds its pages' badges up). One indicator per number, so the top bar carries no second copy.
  const BADGES: Record<string, { count: number | null; note: string }> = {
    "/admin/messages": { count: unreadMessages, note: "unread" },
    "/admin/payouts": { count: queue.payouts, note: "due" },
    "/admin/interns": { count: queue.candidates, note: "awaiting a score" },
    "/admin/proposal-tracker": pipelineBadge(queue.pipeline, queue.meetingsNoLink),
    "/admin/colleges": { count: queue.collegePayouts, note: "withdrawals to pay" },
    "/admin/subscriptions": { count: queue.proRenewals, note: "to renew" },
    "/admin/billing": { count: queue.surplus, note: "surplus to decide" },
    ...Object.fromEntries(Object.entries(financeBadges(queue)).map(([k, b]) => [SECTION_PATH[k as keyof typeof SECTION_PATH], b])),
    "/admin/cgpa-verifications": { count: cgpaPending, note: "to verify" },
    "/admin/meeting-reviews": { count: meetingReviewsPending, note: "to review" },
  };
  /** A badge for one page, or for a section: its views' counts added up, each part named (like Pipeline's). */
  const badgeOf = (hrefs: readonly string[]): { count: number | null; note: string } => {
    const parts = hrefs.map((h) => BADGES[h]).filter((b): b is { count: number; note: string } => b != null && b.count != null);
    if (!parts.length) return { count: null, note: "" };
    if (parts.length === 1) return parts[0];
    return { count: parts.reduce((n, b) => n + b.count, 0), note: `in all: ${parts.map((b) => `${b.count} ${b.note}`).join(" · ")}` };
  };
  const toItem = (e: NavEntry): AdminNavItem | null => {
    const { section: key, ...rest } = e;
    let item: AdminNavItem;
    let hrefs: string[];
    if (key) {
      const s = sections.get(key);
      if (!s) return null;
      // A role that may open only one of the views gets an item named after that view, not the section.
      item = { ...rest, href: s.href, label: s.views.length === 1 ? s.views[0].label : s.label, also: s.views.flatMap((v) => v.paths).filter((p) => p !== s.href) };
      hrefs = s.views.flatMap((v) => v.paths);
    } else {
      if (!canOpen(e.href!)) return null;
      item = { ...rest, href: e.href!, label: e.label! };
      hrefs = [e.href!];
    }
    const b = badgeOf(hrefs);
    const badge = badgeFor(b.count);
    return badge ? { ...item, badge, badgeNote: b.note } : item;
  };
  const groups: AdminNavGroup[] = NAV.map((g) => ({ title: g.title, items: g.items.map(toItem).filter((i): i is AdminNavItem => i !== null) })).filter((g) => g.items.length > 0);
  const footerItem = toItem(FOOTER);

  // The toggles at the top of the combined pages, with each view's own count (the parts of the sidebar badge).
  const toggleSections: ToggleSection[] = [...sections.values()].map((s) => ({
    key: s.key,
    label: s.label,
    views: s.views.map((v) => ({ key: v.key, label: v.label, href: v.href, paths: v.paths, ...badgeOf(v.paths) })),
  }));

  // The palette lists every page by its own name: sidebar items, each toggle view, the Pipeline's Meetings view, and
  // the pages with no sidebar item.
  const paletteItems = [...groups, { title: "Settings", items: footerItem ? [footerItem] : [] }].flatMap((g) =>
    g.items.flatMap((i) => {
      const s = [...sections.values()].find((x) => x.href === i.href);
      return s ? s.views.map((v) => ({ href: v.href, label: v.label, group: g.title ?? "" })) : [{ href: i.href, label: i.label, group: g.title ?? "" }];
    }),
  );
  if (canOpen("/admin/proposal-tracker") && canOpen("/admin/meetings")) {
    const at = paletteItems.findIndex((i) => i.href === "/admin/proposal-tracker");
    paletteItems.splice(at + 1, 0, { href: "/admin/proposal-tracker?view=meetings", label: "Meetings", group: "Overview" });
  }
  paletteItems.push(...PALETTE_ONLY.filter((p) => canOpen(p.href)));
  // A page listed in two sidebar groups (Payouts) appears once in the palette.
  const seenInPalette = new Set<string>();
  const paletteUnique = paletteItems.filter((i) => !seenInPalette.has(i.href) && Boolean(seenInPalette.add(i.href)));

  return (
    <AdminShell
      homeHref="/admin/dashboard"
      groups={groups}
      footerItem={footerItem ?? undefined}
      account={{ name: adminName ?? session.email.split("@")[0], email: session.email, subtitle: roleName(session.permissions) }}
      menu={[{ href: "/admin/account", label: "Your account", icon: <CircleUserRound /> }]}
      topActions={<CommandPalette items={paletteUnique} />}
      signOutTo="/admin/login"
      initialCollapsed={cookieStore.get(RAIL_COOKIE)?.value === "1"}
      initialTheme={parseAdminTheme(cookieStore.get(ADMIN_THEME_COOKIE)?.value)}
      unreadMessages={unreadMessages ?? 0}
      crumbLabels={NAV_LABELS}
      rootCrumb={{ label: "Workspace", href: "/admin/dashboard" }}
    >
      <SectionToggle sections={toggleSections} />
      <LiveRefresh everyMs={60_000} />
      {children}
    </AdminShell>
  );
}

function roleName(permissions: string[] | undefined): string {
  return permissions?.includes("*") ? "Super admin" : "Staff";
}
