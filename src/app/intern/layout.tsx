import { LiveRefresh } from "@/components/app/live-refresh";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, count, eq } from "drizzle-orm";
import {
  BadgeCheck,
  Bell,
  BriefcaseBusiness,
  CalendarCheck2,
  CircleUserRound,
  ClipboardCheck,
  House,
  LayoutList,
  ReceiptIndianRupee,
  ScrollText,
  Settings2,
} from "lucide-react";

import { ConsoleShell, type ConsoleNavItem } from "@/components/layout/console-shell";
import { RAIL_COOKIE } from "@/lib/rail";
import { ViewAsBanner } from "@/components/admin/view-as-banner";
import { PresenceHeartbeat } from "@/components/app/presence-heartbeat";
import { TermsGate } from "@/components/app/terms-gate";
import { WarningGate } from "@/components/app/warning-gate";
import { pendingWarningFor } from "@/lib/moderation/standing-db";
import { ToastProvider } from "@/components/app/toast";
import { CollegeLive } from "@/components/intern/college-live";
import { DismissedGuard } from "@/components/dismissed-guard";
import { driveBannerKey } from "@/lib/dismissed-keys";
import { liveDriveForMember } from "@/lib/college/live-drive";
import { getSession, loginRedirectFor } from "@/lib/auth";
import { AccountGuard } from "@/components/app/account-guard";
import { getDb, schema } from "@/lib/db";
import { membershipOf } from "@/lib/college/membership";
import { loadInternData } from "@/lib/intern-data";
import { nextAction, type Stage } from "@/lib/journey";
import { SITE } from "@/lib/content/site";
import { shouldShowTermsPrompt } from "@/lib/terms";
import { internUnlockState } from "@/lib/intern-unlock";
import { isNavLocked, isOpenInternPage, lockEnabled, lockedHref, precompleteVerdict, PRECOMPLETE_LOCK_TEXT } from "@/lib/intern-lock";
import { profileCompleteFrom } from "@/lib/intern-precomplete";

export const metadata = { title: "Findtern" };

/**
 * Navigation follows the stage: someone whose first offer is sitting unread
 * doesn't need Timesheets in front of them, and someone three weeks into a
 * role doesn't need Offers. The stage is derived from the rows, never
 * stored, so it can't disagree with the data. These are also the phone
 * tab bar; everything else sits under "More".
 */
const STAGE_NAV: Record<Stage, ConsoleNavItem[]> = {
  seeking: [
    { href: "/intern/dashboard", label: "Home", icon: <House /> },
    { href: "/intern/proposals", label: "Offers", icon: <BriefcaseBusiness /> },
    { href: "/intern/interviews", label: "Interviews", icon: <CalendarCheck2 /> },
  ],
  working: [
    { href: "/intern/dashboard", label: "Home", icon: <House /> },
    { href: "/intern/timesheets", label: "Timesheets", icon: <LayoutList /> },
    { href: "/intern/earnings", label: "Stipend", icon: <ReceiptIndianRupee /> },
    { href: "/intern/interviews", label: "Interviews", icon: <CalendarCheck2 /> },
  ],
};

/** The tab bar before payment: the three open entries first, then Offers, locked (the rest sit under More). */
const LOCKED_STAGE_NAV: ConsoleNavItem[] = [
  { href: "/intern/dashboard", label: "Home", icon: <House /> },
  { href: "/intern/documents", label: "Documents", icon: <BadgeCheck /> },
  { href: "/intern/profile", label: "Your profile", icon: <CircleUserRound /> },
  { href: "/intern/proposals", label: "Offers", icon: <BriefcaseBusiness /> },
];

const MORE_NAV: ConsoleNavItem[] = [
  { href: "/intern/proposals", label: "Offers", icon: <BriefcaseBusiness /> },
  { href: "/intern/interviews", label: "Interviews", icon: <CalendarCheck2 /> },
  { href: "/intern/record", label: "Record", icon: <ScrollText /> },
  { href: "/intern/timesheets", label: "Timesheets", icon: <LayoutList /> },
  { href: "/intern/earnings", label: "Stipend", icon: <ReceiptIndianRupee /> },
  { href: "/intern/documents", label: "Documents", icon: <BadgeCheck /> },
  { href: "/intern/profile", label: "Your profile", icon: <CircleUserRound /> },
  { href: "/intern/notifications", label: "Notifications", icon: <Bell /> },
  { href: "/intern/settings", label: "Settings", icon: <Settings2 /> },
];

/**
 * The tab bar while the profile is not complete (unpaid interns only): Home and Complete profile are the open
 * entries; Documents and Your profile are locked "until the profile is complete" (they send you to onboarding),
 * and Offers is locked for payment. Settings and Notifications are open, under More.
 */
const PRECOMPLETE_STAGE_NAV: ConsoleNavItem[] = [
  { href: "/intern/dashboard", label: "Home", icon: <House /> },
  { href: "/intern/onboarding", label: "Complete profile", icon: <ClipboardCheck /> },
  { href: "/intern/documents", label: "Documents", icon: <BadgeCheck /> },
  { href: "/intern/profile", label: "Your profile", icon: <CircleUserRound /> },
  { href: "/intern/proposals", label: "Offers", icon: <BriefcaseBusiness /> },
];

/**
 * The intern shell.
 *
 * The stage and the attention list are derived here, once, from the rows the
 * candidate already owns, and handed down as props. A screen therefore cannot
 * show a navigation item that does not apply to this person, and the attention
 * dot cannot disagree with the status strip, because both come from the same
 * Thread.
 *
 * Everything below this is a child, so the sidebar and the tab bar are decided
 * by the database rather than by a route segment. That is the whole mechanism
 * behind "the app changes shape when the job starts".
 */
export default async function InternLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session || session.role !== "intern") redirect(await loginRedirectFor("intern"));

  // A first confirmed violation is a warning the person must acknowledge: a blocking notice until they do. A failed read shows nothing (never traps anyone); an admin viewing as them is not shown it.
  const pendingWarning = session.impersonator ? false : Boolean(await pendingWarningFor({ type: "intern", id: session.uid }).catch(() => null));

  // Independent reads, in parallel. loadInternData is cache()d, so the page's own call reuses this one.
  // The live drive rides along (found from the student's id, not from the membership row), so the layout is one wave.
  const [data, { name, termsVersion }, [unread], college, lockState, liveDrive] = await Promise.all([
    loadInternData(session.uid),
    fullName(session.uid),
    getDb()
      .select({ value: count() })
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.recipientType, "intern"),
          eq(schema.notifications.recipientId, session.uid),
          eq(schema.notifications.isRead, false),
        ),
      ),
    // Only college members heartbeat; "View as" must not mark the student online.
    session.impersonator ? null : membershipOf(session.uid).catch(() => null),
    // Payment lock (WP2): paid or grandfathered = unlocked. A failed lookup shows the nav unlocked; the proxy and the APIs decide on their own.
    lockEnabled() ? internUnlockState(session.uid) : "unlocked",
    // The drive banner is rendered by the server too, so it is in the first paint instead of arriving with the first heartbeat.
    session.impersonator ? null : liveDriveForMember(session.uid).catch(() => null),
  ]);
  const lockedNav = lockState === "locked";
  // Second line behind the proxy: the same decision, for a page the proxy let through (it only fails open on a database error).
  const here = (await headers()).get("x-ft-path");
  if (lockedNav && here && !isOpenInternPage(here)) redirect(lockedHref(here));
  // Before the profile is complete (and unpaid) Documents and Your profile close too: they send you to onboarding, which
  // is always open, so this cannot loop. The pages repeat the check (a client-side move does not re-run this layout).
  // An unreadable checklist is null and fails open.
  const profileComplete = lockedNav ? profileCompleteFrom(data) : null;
  const precomplete = lockedNav && profileComplete === false;
  if (precomplete && here && precompleteVerdict({ pathname: here, complete: profileComplete, locked: lockedNav }) === "redirect_onboarding") {
    redirect("/intern/onboarding");
  }
  const action = nextAction(data.thread);
  const attentionHrefs = action ? [action.href ?? "/intern/dashboard"] : [];

  // Uploaded photos only; a saved outside URL is never rendered.
  const photoUrl = data.document?.profilePhotoName ? "/api/intern/avatar" : null;
  const unreadAlerts = Number(unread?.value ?? 0);

  const badge = (n: number) => (n > 99 ? "99+" : n);
  // Before payment: Home, Documents and Your profile lead (the three that are open; before the profile is complete,
  // Home and Complete profile lead and those two are locked), and every other entry
  // carries a lock and points at /intern/locked. The lock is the same rule the proxy enforces (lib/intern-lock.ts).
  const mainSource = precomplete ? PRECOMPLETE_STAGE_NAV : lockedNav ? LOCKED_STAGE_NAV : STAGE_NAV[data.stage];
  const lock = (i: ConsoleNavItem): ConsoleNavItem => {
    // Open under the payment lock, closed only until the profile is complete: lock it. The href stays, so every entry
    // has its own link; the page sends the intern to onboarding.
    if (precomplete && (i.href === "/intern/documents" || i.href === "/intern/profile")) {
      return { ...i, locked: true, lockedNote: PRECOMPLETE_LOCK_TEXT };
    }
    return isNavLocked(i.href, !lockedNav) ? { ...i, href: lockedHref(i.href), locked: true } : i;
  };
  const main = mainSource.map((item) => ({
    ...lock(item),
    attention: !lockedNav && attentionHrefs.some((h) => h.startsWith(item.href)) && item.href !== "/intern/dashboard",
  }));
  const more = MORE_NAV.filter((i) => !mainSource.some((m) => m.href === i.href)).map((i) => {
    if (i.href === "/intern/notifications" && unreadAlerts > 0) return { ...i, badge: badge(unreadAlerts) };
    return lock(i);
  });

  return (
    <ToastProvider>
    <ConsoleShell
      homeHref="/intern/dashboard"
      groups={[{ items: main }, { title: "More", items: more }]}
      tabs={main}
      account={{ name, email: session.email, photoUrl }}
      menu={[
        { href: "/intern/profile", label: "Your profile", icon: <CircleUserRound /> },
        { href: "/intern/documents", label: "Documents", icon: <BadgeCheck /> },
        { href: "/intern/settings", label: "Settings & bank details", icon: <Settings2 /> },
      ]}
      alerts={{ href: "/intern/notifications", count: unreadAlerts }}
      help={{ faqHref: "/faq#interns", contactHref: "/contact", email: SITE.email }}
      signOutTo="/login?as=intern"
      initialCollapsed={(await cookies()).get(RAIL_COOKIE)?.value === "1"}
      rootCrumb={{ label: "Home", href: "/intern/dashboard" }}
      // Detail pages read "Offers", not "Offers / Details": the title names the record.
      crumbParents={{}}
      width="reading"
      tone="light"
      cards="flat"
      banner={session.impersonator ? <ViewAsBanner viewing={name} admin={session.impersonator.email} /> : null}
    >
      {/* Presence, drive banner and call alerts only exist for partner colleges. */}
      {college?.isPartner ? (
        <CollegeLive
          collegeName={college.name}
          vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
          initialDrive={liveDrive ? { id: liveDrive.id, title: liveDrive.title, endsAt: liveDrive.endsAt.toISOString() } : null}
        />
      ) : null}
      {liveDrive ? <DismissedGuard store="session" storageKey={driveBannerKey(liveDrive.id)} name="drive" /> : null}
      {/* Locked students beat too (navigation stays locked): "Never online" on admin and college screens must mean never. */}
      <PresenceHeartbeat />
      {session.impersonator ? null : <AccountGuard role="intern" />}
      <LiveRefresh everyMs={60_000} />
      {children}
      {pendingWarning ? <WarningGate /> : null}
      <TermsGate role="intern" initialOpen={termsVersion !== undefined && shouldShowTermsPrompt({ acceptedVersion: termsVersion, impersonating: !!session.impersonator })} />
    </ConsoleShell>
    </ToastProvider>
  );
}

/**
 * The session carries the email only, so the name is one indexed read, and the
 * accepted terms version rides along. A failed read leaves the version
 * undefined, which never shows the pop-up (fail open, like the employer layout).
 */
async function fullName(uid: string): Promise<{ name: string; termsVersion: string | null | undefined }> {
  try {
    const db = getDb();
    const [row] = await db
      .select({ first: schema.users.firstName, last: schema.users.lastName, termsVersion: schema.users.termsAcceptedVersion })
      .from(schema.users)
      .where(eq(schema.users.id, uid))
      .limit(1);
    const name = `${row?.first ?? ""} ${row?.last ?? ""}`.trim();
    return { name: name || "Candidate", termsVersion: row?.termsVersion ?? null };
  } catch {
    return { name: "Candidate", termsVersion: undefined };
  }
}

