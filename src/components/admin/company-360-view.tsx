import Link from "next/link";
import { effectiveProposalStatus } from "@/lib/proposal-expiry";
import { isHiredProposal } from "@/lib/hire-status";
import { isOpenProject } from "@/lib/projects/lifecycle";
import { ExternalLink, Globe, Mail, Phone } from "lucide-react";

import { CompanyActiveToggle, CompanyDeleteButton, CompanyFteSelect } from "@/components/admin/company-controls";
import { fteOf } from "@/lib/admin/fte";
import { DataTable } from "@/components/admin/data-table";
import { ProposalStatusEditor } from "@/components/admin/proposal-status-editor";
import { StatusBadge } from "@/components/admin/status-badge";
import { interviewLifecycle } from "@/lib/interview-lifecycle";
import { DetailRow, Pill, SectionHead } from "@/components/app/primitives";
import { AdminAvatar } from "@/components/admin/avatar";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { InfoList, InfoRow, QuickAction, RecordCard, RecordLayout } from "@/components/admin/record-layout";
import { latestActivityAt, telHref } from "@/lib/admin/record-activity-format";
import type { ActivityEntry } from "@/lib/admin/record-activity.types";
import { ADMIN_PILL_SECONDARY, ADMIN_SURFACE } from "@/components/admin/surface";
import { toQueryString } from "@/lib/admin/params";
import type { CompanyLedger, HireLedger } from "@/lib/admin/company-ledger";
import type { Employer, EmployerPayment, Interview, Project, Proposal } from "@/lib/db/schema";
import { formatMoneyTotal, type Money } from "@/lib/admin/billing/currency";
import { formatDate, formatMoney, formatSlotTime } from "@/lib/format";

/** Any money in either currency. */
const hasMoney = (m: Money) => m.inr > 0 || m.usd > 0;
import { parseOffer } from "@/lib/offer";
import { cn } from "@/lib/utils";
import { isSettledStatus, orderRefunds } from "@/lib/refund-accounting";
import { RecordRefundButton } from "@/components/admin/record-refund-dialog";
import { buttonClass } from "@/components/ui/button";
import { StatCard } from "@/components/admin/stat-card";
import { ProjectDetailsButton } from "@/components/admin/project-details";
import { normalizeStatus } from "@/lib/projects/lifecycle";
import { STATUS_ORDER, statusMeta } from "@/app/employer/projects/status";
import { engagementOf } from "@/lib/admin/projects-board-pure";

/**
 * Company 360 (legacy admin-company-detail.tsx): a profile first (ADP-04),
 * then one tab per record type. Tabs are links (`?tab=`), so a tab can be
 * shared and the back button works; every list is the shared DataTable.
 */

export type Company360Tab = "profile" | "projects" | "proposals" | "interviews" | "payments" | "dues" | "hired";

type InternLite = { id: string; firstName: string | null; lastName: string | null; email: string | null };

const money = (minor: number | null | undefined, currency: string | null | undefined) =>
  minor == null ? "-" : formatMoney(minor, String(currency).toUpperCase() === "USD" ? "USD" : "INR");

// Live = published (or legacy "active", or blank). Paused, draft, rejected and closed are not.

function slotOf(i: Interview): Date | null {
  const s = i.selectedSlot === 1 ? i.slot1 : i.selectedSlot === 2 ? i.slot2 : i.selectedSlot === 3 ? i.slot3 : null;
  return s ?? null;
}

export function Company360View({
  tab,
  params,
  company,
  projects,
  proposals,
  interviews,
  payments,
  interns,
  ledger,
  actions,
  standing,
  canWrite,
  canRefund = false,
  viewAs,
  activities,
}: {
  tab: Company360Tab;
  params: Record<string, string>;
  company: Omit<Employer, "password">;
  projects: Project[];
  proposals: Proposal[];
  interviews: Interview[];
  payments: EmployerPayment[];
  interns: InternLite[];
  ledger: CompanyLedger;
  /** Pill buttons beside the title (Edit contact). */
  actions?: React.ReactNode;
  /** The Account standing panel (freeze and unfreeze); omitted when it could not be loaded. */
  standing?: React.ReactNode;
  /** Without it the account switches and Delete are shown as plain text or left out. */
  canWrite: boolean;
  /** May record a manual refund on a paid order (transactions:write). */
  canRefund?: boolean;
  /** The "View as company" tile, shown with the card's quick actions. */
  viewAs?: React.ReactNode;
  /** The Activities timeline; null when it could not be loaded. */
  activities: ActivityEntry[] | null;
}) {
  const base = `/admin/companies/${company.id}`;
  const internName = new Map(interns.map((u) => [u.id, `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email || "Candidate"]));
  const projectName = new Map(projects.map((p) => [p.id, p.projectName]));
  const nameOf = (id: string) => internName.get(id) ?? "Candidate";

  const now = new Date().getTime();
  const upcoming = interviews.filter((i) => interviewLifecycle(i, now).state === "upcoming" && (slotOf(i)?.getTime() ?? 0) > now).length;
  const hired = proposals.filter((p) => isHiredProposal(p));
  const activeProjects = projects.filter((p) => isOpenProject(p)).length; // the same rule as Companies and Projects
  const projectStatus = STATUS_ORDER.find((s) => s === params.status);
  const shownProjects = projectStatus ? projects.filter((p) => normalizeStatus(p.status || "published") === projectStatus) : projects;
  const dues = ledger.hires.filter((h) => h.dueMinor > 0 || h.plan === "monthly" || h.plan === "postpaid");
  const fte = fteOf(company.internationalFteStatus);

  const tabs: { key: Company360Tab; label: string; count?: number }[] = [
    { key: "profile", label: "Profile" },
    { key: "projects", label: "Projects", count: projects.length },
    { key: "proposals", label: "Proposals", count: proposals.length },
    { key: "interviews", label: "Interviews", count: interviews.length },
    { key: "payments", label: "Payments", count: payments.length },
    { key: "dues", label: "Dues per hire", count: dues.length },
    { key: "hired", label: "Hired", count: hired.length },
  ];

  const location = [company.city, company.state, company.country].filter(Boolean).join(", ");
  const callHref = telHref(company.countryCode, company.phoneNumber);
  const logo = company.logoUrl && /^(\/(?!\/)|https:\/\/)/.test(company.logoUrl) ? company.logoUrl : null;
  const website = company.websiteUrl ? (/^https?:\/\//i.test(company.websiteUrl) ? company.websiteUrl : `https://${company.websiteUrl}`) : null;

  const info = (
    <InfoList>
      <InfoRow label="Status">
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge value={company.isActive ? "active" : "inactive"} />
          <Pill tone={company.onboardingCompleted ? "live" : "waiting"}>
            {company.onboardingCompleted ? "Onboarding complete" : "Onboarding pending"}
          </Pill>
          {fte !== "none" ? <Pill tone={fte === "approved" ? "paid" : "waiting"}>International FTE {fte}</Pill> : null}
        </span>
      </InfoRow>
      <InfoRow label="Primary contact">{company.primaryContactName || company.name || <span className="font-normal text-text-subtle">Not given</span>}</InfoRow>
      <InfoRow label="Email">
        <a href={`mailto:${company.companyEmail}`} className="break-all underline-offset-4 hover:underline touch:inline-flex touch:min-h-11 touch:items-center">
          {company.companyEmail}
        </a>
      </InfoRow>
      <InfoRow label="Phone">
        {company.phoneNumber ? (
          <span className="nums">
            {company.countryCode} {company.phoneNumber}
          </span>
        ) : (
          <span className="font-normal text-text-subtle">Not given</span>
        )}
      </InfoRow>
      <InfoRow label="Location">{location || <span className="font-normal text-text-subtle">Not given</span>}</InfoRow>
      <InfoRow label="Website">
        {website ? (
          <a href={website} target="_blank" rel="noopener noreferrer" className="break-all underline-offset-4 hover:underline touch:inline-flex touch:min-h-11 touch:items-center">
            {company.websiteUrl}
          </a>
        ) : (
          <span className="font-normal text-text-subtle">Not given</span>
        )}
      </InfoRow>
      <InfoRow label="Company size">{company.companySize || <span className="font-normal text-text-subtle">Not given</span>}</InfoRow>
    </InfoList>
  );

  return (
    <RecordLayout
      title={company.companyName}
      subtitle={`Created on ${formatDate(company.createdAt)}`}
      backHref="/admin/companies"
      backLabel="All companies"
      actions={actions}
      left={
        <RecordCard
          avatar={<AdminAvatar name={company.companyName} id={company.id} photoUrl={logo} size="xl" />}
          name={company.companyName}
          idLine={`Company · ID ${company.id.slice(0, 8)}`}
          lastActivityAt={latestActivityAt(activities)}
          quickActions={
            <>
              <QuickAction href={`mailto:${company.companyEmail}`} label={`Email ${company.companyName}`}>
                <Mail className="size-5" aria-hidden />
              </QuickAction>
              {callHref ? (
                <QuickAction href={callHref} label={`Call ${company.companyName}`}>
                  <Phone className="size-5" aria-hidden />
                </QuickAction>
              ) : null}
              {viewAs}
            </>
          }
          info={info}
          activities={activities}
        />
      }
    >
      <div className="@container min-w-0 space-y-[var(--admin-gap)]">
        {/* Link tabs: ?tab= stays in the URL, so a tab can be shared and the back button works. */}
        <AdminTabs
          label="Company records"
          active={tab}
          items={tabs.map((t) => ({
            key: t.key,
            label: t.label,
            count: t.count,
            href: `${base}${toQueryString({ tab: t.key === "profile" ? "" : t.key })}`,
          }))}
        />

        {standing}

        {/* Four figures; two across until the column is wide enough for four. */}
        <div className="grid grid-cols-2 gap-[var(--admin-gap)] @2xl:grid-cols-4 [&_.leading-none]:text-[1.75rem]">
          <StatCard label="Projects" value={projects.length} hint={`${activeProjects} active`} href={`${base}?tab=projects`} />
          <StatCard label="Proposals sent" value={proposals.length} hint={`${hired.length} hired`} href={`${base}?tab=proposals`} />
          <StatCard label="Interviews" value={interviews.length} hint={upcoming ? `${upcoming} upcoming` : "None upcoming"} href={`${base}?tab=interviews`} />
          <StatCard
            featured
            label="Paid to date"
            value={formatMoneyTotal(ledger.totalsByCurrency.paid, "split")}
            hint={
              (hasMoney(ledger.totalsByCurrency.refunded) ? `${formatMoneyTotal(ledger.totalsByCurrency.refunded, "split")} refunded, net ${formatMoneyTotal(ledger.totalsByCurrency.netPaid, "split")}. ` : "") +
              (hasMoney(ledger.totalsByCurrency.remaining)
                ? `${formatMoneyTotal(ledger.totalsByCurrency.remaining, "split")} still due of ${formatMoneyTotal(ledger.totalsByCurrency.billed, "split")}`
                : "Nothing due")
            }
            tone={hasMoney(ledger.totalsByCurrency.remaining) ? "warning" : "neutral"}
            href={`${base}?tab=dues`}
          />
        </div>

      {tab === "profile" ? <ProfileTab company={company} fte={fte} canWrite={canWrite} /> : null}

      {tab === "projects" ? (
        <DataTable
          basePath={base}
          params={params}
          page={1}
          pages={1}
          total={shownProjects.length}
          perPage={Math.max(shownProjects.length, 1)}
          rows={shownProjects}
          noun="projects"
          filters={[{ key: "status", label: "Status", options: STATUS_ORDER.map((s) => ({ value: s, label: statusMeta(s).label })) }]}
          caption="Projects posted by this company"
          empty={{ title: "No projects yet", body: "This company hasn't posted a project. Projects appear here once they create one." }}
          columns={[
            {
              header: "Project",
              cell: (p) => (
                <div className="min-w-0 max-w-72">
                  <p className="truncate font-medium text-ink-900" title={p.projectName}>
                    {p.projectName}
                  </p>
                  {p.scopeOfWork ? (
                    <p className="truncate text-xs text-ink-600" title={p.scopeOfWork}>
                      {p.scopeOfWork}
                    </p>
                  ) : null}
                </div>
              ),
            },
            { header: "Work mode", cell: (p) => <span className="capitalize">{p.locationType || "Remote"}</span> },
            {
              header: "Location",
              cell: (p) => [p.city, p.state].filter(Boolean).join(", ") || (p.preferredLocations ?? []).slice(0, 2).join(", ") || "-",
            },
            { header: "Timezone", cell: (p) => p.timezone || "-" },
            {
              header: "Skills",
              cell: (p) => {
                const skills = p.skills ?? [];
                return skills.length ? (
                  <span className="block max-w-56 truncate" title={skills.join(", ")}>
                    {skills.join(", ")}
                  </span>
                ) : (
                  "-"
                );
              },
            },
            { header: "Full-time after internship", cell: (p) => engagementOf(p).ftAfterInternship },
            { header: "Status", cell: (p) => <StatusBadge value={isOpenProject(p) ? "active" : p.status || "closed"} label={statusMeta(p.status || "published").label} /> },
            { header: "Posted", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.createdAt)}</span> },
            { header: "Details", cell: (p) => <ProjectDetailsButton project={p} /> },
          ]}
        />
      ) : null}

      {tab === "proposals" ? (
        <DataTable
          basePath={base}
          params={params}
          page={1}
          pages={1}
          total={proposals.length}
          perPage={Math.max(proposals.length, 1)}
          rows={proposals}
          noun="proposals"
          caption="Proposals sent by this company"
          empty={{ title: "No proposals yet", body: "This company hasn't sent an offer. Offers appear here as soon as one is sent." }}
          columns={[
            {
              header: "Candidate",
              cell: (p) => (
                <Link href={`/admin/interns/${p.internId}`} className="font-medium text-brand-700 hover:underline">
                  {nameOf(p.internId)}
                </Link>
              ),
            },
            {
              header: "Role",
              cell: (p) => {
                const o = parseOffer(p.offerDetails, p.currency);
                return (
                  <div className="min-w-0 max-w-60">
                    <p className="truncate text-ink-900">{o.roleTitle || "Internship"}</p>
                    <p className="truncate text-xs text-ink-600">{projectName.get(p.projectId) ?? "Project"}</p>
                  </div>
                );
              },
            },
            {
              header: "Type",
              cell: (p) => {
                const o = parseOffer(p.offerDetails, p.currency);
                return o.fullTime ? "Full-time" : `Internship · ${o.months} mo`;
              },
            },
            {
              header: "Amount",
              align: "right",
              cell: (p) => {
                const o = parseOffer(p.offerDetails, p.currency);
                return o.fullTime ? (
                  <span className="whitespace-nowrap">{money(o.fullTime.annualCtcMinor, o.currency)} CTC</span>
                ) : o.monthlyMinor != null ? (
                  <span className="whitespace-nowrap">{money(o.monthlyMinor, o.currency)}/mo</span>
                ) : (
                  "-"
                );
              },
            },
            { header: "Start", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(parseOffer(p.offerDetails, p.currency).startDate)}</span> },
            { header: "Status", cell: (p) => <StatusBadge value={effectiveProposalStatus(p)} /> /* true status: a sent offer past its start date is expired */ },
            { header: "Sent", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.createdAt)}</span> },
            { header: "Change", cell: (p) => <ProposalStatusEditor proposalId={p.id} status={p.status} offerDetails={p.offerDetails} /> },
          ]}
        />
      ) : null}

      {tab === "interviews" ? (
        <DataTable
          basePath={base}
          params={params}
          page={1}
          pages={1}
          total={interviews.length}
          perPage={Math.max(interviews.length, 1)}
          rows={interviews}
          noun="interviews"
          caption="Interviews with this company"
          empty={{ title: "No interviews", body: "This company hasn't asked any candidate for an interview yet." }}
          columns={[
            {
              header: "Candidate",
              cell: (i) => (
                <Link href={`/admin/interns/${i.internId}`} className="font-medium text-brand-700 hover:underline">
                  {nameOf(i.internId)}
                </Link>
              ),
            },
            { header: "Project", cell: (i) => (i.projectId ? projectName.get(i.projectId) ?? "-" : "-") },
            {
              header: "Slots",
              cell: (i) => {
                const chosen = slotOf(i);
                if (chosen) return <span className="nums whitespace-nowrap font-medium text-ink-900">{formatSlotTime(chosen, i.timezone)}</span>;
                const offered = [i.slot1, i.slot2, i.slot3].filter((s): s is Date => Boolean(s));
                return offered.length ? (
                  <ul className="nums space-y-0.5 whitespace-nowrap text-ink-700">
                    {offered.map((s, n) => (
                      <li key={n}>{formatSlotTime(s, i.timezone)}</li>
                    ))}
                  </ul>
                ) : (
                  "No slot offered"
                );
              },
            },
            { header: "Timezone", cell: (i) => i.timezone || "Asia/Kolkata" },
            {
              header: "Meeting",
              cell: (i) =>
                i.meetingLink ? (
                  <a href={i.meetingLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">
                    Open link <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                ) : (
                  <span className="text-text-subtle">No link</span>
                ),
            },
            { header: "Status", cell: (i) => <StatusBadge value={interviewLifecycle(i).status} /> },
            { header: "Created", cell: (i) => <span className="nums whitespace-nowrap">{formatDate(i.createdAt)}</span> },
          ]}
        />
      ) : null}

      {tab === "payments" ? (
        <DataTable
          basePath={base}
          params={params}
          page={1}
          pages={1}
          total={payments.length}
          perPage={Math.max(payments.length, 1)}
          rows={payments}
          noun="payments"
          caption="Payments by this company"
          empty={{ title: "No payments", body: "No order has been opened by this company. Paid and unfinished checkouts both appear here." }}
          columns={[
            { header: "Order", cell: (p) => <span className="nums text-xs text-ink-800">{p.orderId || p.id.slice(0, 10)}</span> },
            {
              header: "Candidates",
              cell: (p) => {
                const ids = ledger.payments.get(p.id)?.proposalIds ?? [];
                const names = ids.map((id) => proposals.find((x) => x.id === id)).filter(Boolean).map((x) => nameOf(x!.internId));
                return names.length ? <span className="block max-w-52 truncate" title={names.join(", ")}>{names.join(", ")}</span> : "-";
              },
            },
            {
              header: "Project",
              cell: (p) => {
                const ids = ledger.payments.get(p.id)?.proposalIds ?? [];
                const names = [...new Set(ids.map((id) => proposals.find((x) => x.id === id)?.projectId).filter(Boolean).map((pid) => projectName.get(pid!) ?? "Project"))];
                return names.length ? <span className="block max-w-52 truncate" title={names.join(", ")}>{names.join(", ")}</span> : "-";
              },
            },
            {
              header: "Type",
              cell: (p) => {
                const info = ledger.payments.get(p.id);
                return info?.type ? `${info.type} · ${info.mode}` : info?.mode ?? "-";
              },
            },
            {
              header: "Amount",
              align: "right",
              cell: (p) => {
                const refunded = ledger.payments.get(p.id)?.refundedMinor ?? 0;
                return (
                  <div>
                    <span className="font-semibold text-ink-900">{money(p.amountMinor, p.currency)}</span>
                    {refunded > 0 ? <p className="text-xs text-text-subtle">refunded {money(refunded, p.currency)} · net {money(Math.max(0, p.amountMinor - refunded), p.currency)}</p> : null}
                  </div>
                );
              },
            },
            { header: "Status", cell: (p) => <StatusBadge value={p.status} /> },
            { header: "Paid", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.paidAt)}</span> },
            { header: "Created", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.createdAt)}</span> },
            ...(canRefund
              ? [
                  {
                    header: "Refund",
                    cell: (p: EmployerPayment) =>
                      isSettledStatus(p.status) && p.orderId ? (
                        <RecordRefundButton orderId={p.orderId} currency={p.currency} leftMinor={orderRefunds(p).netMinor} party={company.companyName} className={buttonClass({ variant: "outline", size: "sm", className: ADMIN_PILL_SECONDARY })} />
                      ) : null,
                  },
                ]
              : []),
          ]}
        />
      ) : null}

      {tab === "dues" ? <DuesTab base={base} params={params} hires={ledger.hires} ledger={ledger} nameOf={nameOf} projectName={projectName} /> : null}

      {tab === "hired" ? (
        <DataTable
          basePath={base}
          params={params}
          page={1}
          pages={1}
          total={hired.length}
          perPage={Math.max(hired.length, 1)}
          rows={hired}
          noun="hires"
          caption="Candidates hired by this company"
          empty={{ title: "No hires yet", body: "A candidate shows here once the company has paid for an accepted offer." }}
          columns={[
            {
              header: "Candidate",
              cell: (p) => (
                <Link href={`/admin/interns/${p.internId}`} className="font-medium text-brand-700 hover:underline">
                  {nameOf(p.internId)}
                </Link>
              ),
            },
            { header: "Project", cell: (p) => projectName.get(p.projectId) ?? "-" },
            { header: "Role", cell: (p) => parseOffer(p.offerDetails, p.currency).roleTitle || "Internship" },
            { header: "Type", cell: (p) => (parseOffer(p.offerDetails, p.currency).fullTime ? "Full-time" : "Internship") },
            { header: "Start", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(parseOffer(p.offerDetails, p.currency).startDate)}</span> },
            { header: "Hired on", cell: (p) => <span className="nums whitespace-nowrap">{formatDate(p.hiredAt ?? p.updatedAt)}</span> },
          ]}
        />
      ) : null}
      </div>
    </RecordLayout>
  );
}

function ProfileTab({ company, fte, canWrite }: { company: Omit<Employer, "password">; fte: "none" | "applied" | "approved"; canWrite: boolean }) {
  const website = company.websiteUrl ? (/^https?:\/\//i.test(company.websiteUrl) ? company.websiteUrl : `https://${company.websiteUrl}`) : null;
  return (
    <div className="grid gap-[var(--admin-gap)] @3xl:grid-cols-2">
      <div className={cn(ADMIN_SURFACE, "min-w-0 p-5 @3xl:row-span-2")}>
        <SectionHead title="Company information" />
        <dl className="divide-y divide-ink-100">
          <DetailRow label="Company name" value={company.companyName} />
          <DetailRow label="Account holder" value={company.name || "-"} />
          <DetailRow label="Email" value={<span className="break-all">{company.companyEmail}</span>} />
          <DetailRow
            label="Website"
            value={
              website ? (
                <a href={website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all text-brand-700 hover:underline">
                  <Globe className="size-3.5 shrink-0" aria-hidden />
                  {company.websiteUrl}
                </a>
              ) : (
                "-"
              )
            }
          />
          <DetailRow label="Company size" value={company.companySize || "-"} />
          <DetailRow label="City / state" value={[company.city, company.state].filter(Boolean).join(", ") || "-"} />
          <DetailRow label="Country" value={company.country || "-"} />
          <DetailRow label="Billing PIN" value={company.billingPincode || "-"} mono />
          <DetailRow label="GSTIN" value={company.gstNumber ? <span className="nums">{company.gstNumber}</span> : "-"} />
          <DetailRow label="Member since" value={formatDate(company.createdAt)} />
        </dl>
      </div>

      <div className={cn(ADMIN_SURFACE, "min-w-0 p-5")}>
        <SectionHead title="Primary contact" hint="First point of contact" />
        <dl className="divide-y divide-ink-100">
          <DetailRow label="Name" value={company.primaryContactName || company.name || "-"} />
          <DetailRow label="Role" value={company.primaryContactRole || "-"} />
          <DetailRow label="Phone" value={`${company.countryCode} ${company.phoneNumber}`} mono />
          <DetailRow label="Email" value={<span className="break-all">{company.companyEmail}</span>} />
        </dl>
        <div className="mt-6">
          <SectionHead title="Escalation contact" hint="Second point of contact" />
          {/* Four dashes said "not given" four times; say it once. */}
          {!company.escalationContactName && !company.escalationContactPhone && !company.escalationContactEmail ? (
            <p className="text-sm text-ink-600">Not given yet.</p>
          ) : (
          <dl className="divide-y divide-ink-100">
            <DetailRow label="Name" value={company.escalationContactName || "-"} />
            <DetailRow label="Role" value={company.escalationContactRole || "-"} />
            <DetailRow
              label="Phone"
              value={[company.escalationContactCountryCode, company.escalationContactPhone].filter(Boolean).join(" ") || "-"}
              mono
            />
            <DetailRow label="Email" value={company.escalationContactEmail ? <span className="break-all">{company.escalationContactEmail}</span> : "-"} />
          </dl>
          )}
        </div>
      </div>

      <div className={cn(ADMIN_SURFACE, "min-w-0 p-5")}>
        <SectionHead title="Account and access" hint="Changes save as soon as you make them." />
        <dl className="divide-y divide-ink-100">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <dt className="text-sm text-ink-600">Sign-in</dt>
            <dd>
              {canWrite ? <CompanyActiveToggle id={company.id} isActive={company.isActive} refresh /> : <span className="text-sm">{company.isActive ? "Active" : "Inactive"}</span>}
            </dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <dt className="text-sm text-ink-600">
              International FTE
              <span className="block text-xs text-text-subtle">
                {fte === "applied" ? "Requested; approve, or set back to Not approved to decline." : "Lets the company send full-time offers in USD."}
              </span>
            </dt>
            <dd>
              {canWrite ? <CompanyFteSelect id={company.id} value={company.internationalFteStatus} refresh /> : <span className="text-sm">{fte === "approved" ? "Approved" : fte === "applied" ? "Applied" : "Not approved"}</span>}
            </dd>
          </div>
        </dl>
      </div>

      {/* Apart from the routine switches above (critique A: Delete sat
          among them in the Account card). */}
      {canWrite ? <div className={cn(ADMIN_SURFACE, "min-w-0 flex flex-wrap items-center justify-between gap-3 p-5")}>
        <div>
          <p className="text-sm font-semibold text-ink-900">Delete company</p>
          <p className="text-sm text-ink-600">Only possible before any proposal, interview or payment.</p>
        </div>
        <CompanyDeleteButton id={company.id} />
      </div> : null}
    </div>
  );
}

function DuesTab({
  base,
  params,
  hires,
  ledger,
  nameOf,
  projectName,
}: {
  base: string;
  params: Record<string, string>;
  hires: HireLedger[];
  ledger: CompanyLedger;
  nameOf: (id: string) => string;
  projectName: Map<string, string>;
}) {
  const totals = ledger.totalsByCurrency;
  const pair = (m: Money) => formatMoneyTotal(m, "split");
  return (
    <div className="space-y-4">
      <div className={cn("grid grid-cols-1 gap-[var(--admin-gap)] [&_.leading-none]:text-[1.75rem]", hasMoney(totals.refunded) ? "@xl:grid-cols-4" : "@xl:grid-cols-3")}>
        <StatCard label="Billed" value={pair(totals.billed)} hint={hasMoney(totals.refunded) ? "Net paid plus still due, per currency" : "Paid plus still due, per currency"} />
        <StatCard label="Paid" value={pair(totals.paid)} hint="Every paid order, as recorded" />
        {hasMoney(totals.refunded) ? <StatCard label="Refunded" value={pair(totals.refunded)} hint={`Net paid ${pair(totals.netPaid)}`} /> : null}
        <StatCard label="Remaining" value={pair(totals.remaining)} hint="Unpaid offers and monthly instalments left" />
      </div>
      <DataTable
        basePath={base}
        params={params}
        page={1}
        pages={1}
        total={hires.length}
        perPage={Math.max(hires.length, 1)}
        rows={hires}
        noun="hires"
        caption="What each hire has cost and still owes"
        empty={{ title: "Nothing billed yet", body: "Accepted and hired offers appear here with what was paid and what is still due." }}
        columns={[
          {
            header: "Candidate",
            cell: (h) => (
              <div className="min-w-0">
                <Link href={`/admin/interns/${h.internId}`} className="font-medium text-brand-700 hover:underline">
                  {nameOf(h.internId)}
                </Link>
                <p className="truncate text-xs text-ink-600">{h.projectId ? projectName.get(h.projectId) ?? "Project" : "Project"}</p>
              </div>
            ),
          },
          {
            header: "Plan",
            cell: (h) => (
              <span className="whitespace-nowrap">
                {h.fullTime ? "Full-time" : h.plan === "monthly" ? "Monthly" : h.plan === "postpaid" ? "Post-paid" : h.plan === "upfront" ? "Paid upfront" : "Not paid yet"}
              </span>
            ),
          },
          {
            header: "Monthly / CTC",
            align: "right",
            cell: (h) => (h.fullTime ? `${money(h.ctcMinor, h.currency)} CTC` : h.monthlyMinor != null ? `${money(h.monthlyMinor, h.currency)}/mo` : "-"),
          },
          { header: "Total", align: "right", cell: (h) => money(h.totalMinor, h.currency) },
          { header: "Paid", align: "right", cell: (h) => money(h.paidMinor, h.currency) },
          {
            header: "Due",
            align: "right",
            cell: (h) => (h.dueMinor > 0 ? <span className="font-semibold text-ink-900">{money(h.dueMinor, h.currency)}</span> : <span className="text-text-subtle">Nothing</span>),
          },
          {
            header: "Months",
            align: "right",
            cell: (h) => (h.fullTime ? "-" : `${h.monthsPaid} of ${h.months}${h.monthsLeft ? ` · ${h.monthsLeft} left` : ""}`),
          },
          { header: "Next due", cell: (h) => <span className="nums whitespace-nowrap">{h.dueMinor > 0 ? formatDate(h.nextDueDate) : "-"}</span> },
          { header: "Status", cell: (h) => <StatusBadge value={h.status} /> },
        ]}
      />
    </div>
  );
}
