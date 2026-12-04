import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { isActiveHire } from "@/lib/hire-status";
import { Clock } from "lucide-react";

import { getDb, schema } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { canAccess } from "@/lib/security/guards";
import { formatSlotTime } from "@/lib/format";
import { meetingTime } from "@/lib/employer-interview-rules";
import { serializeJoinInput } from "@/lib/interview-join";
import { JoinMeetingButton } from "@/components/employer/meeting-join";
import { projectZone } from "@/lib/timezones";
import { ProposalAvatar } from "@/components/employer/proposal-avatar";
import { buttonClass } from "@/components/ui/button";
import { FullTimeOfferButton } from "@/components/employer/full-time-offer-button";
import { CompleteInternshipButton } from "@/components/employer/complete-internship";
import { ProposalActions } from "@/components/employer/proposal-actions";
import { ProposalOfferForm } from "@/components/employer/proposal-offer-form";
import { CgpaNotice, ExpiredNotice } from "@/components/employer/proposal-detail/cgpa-notice";
import { TakedownBanner } from "@/components/employer/takedown-banner";
import { ProposalView } from "./proposal-view";
import { loadEmployerProposalView } from "./view-data";
import { BookMeetingButton } from "@/components/meetings/book-meeting-dialog";

export const metadata: Metadata = {
  title: "Proposal",
  robots: { index: false, follow: false },
};

type Proposal = typeof schema.proposals.$inferSelect;

/**
 * One proposal, from the employer's side.
 *
 * The session says who you are; `canAccess` says whether this proposal is
 * yours. Checking only the first is the legacy IDOR. A proposal belonging to
 * another employer is a `notFound()`, not a 403.
 *
 * Layout: the four numbers an employer decides on sit in one strip under the
 * title; the terms follow in the order the candidate reads them; status, the
 * next step and every action stay in the side column. `offerState` is shared
 * with the list, so the two never disagree about what can still be done.
 */
export default async function EmployerProposalDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** `?edit=1` (the list's Edit button, and old /proposals/:id/edit links) opens the editor. */
  searchParams: Promise<{ edit?: string }>;
}) {
  const { id } = await params;
  const { edit } = await searchParams;
  const session = await requireRole("employer");

  let proposal: Proposal | undefined;
  try {
    const [row] = await getDb().select().from(schema.proposals).where(eq(schema.proposals.id, id)).limit(1);
    proposal = row;
  } catch (err) {
    // A real outage is an error page, not a 404 that says the offer is gone.
    console.error("[employer/proposal] load failed", err);
    throw new Error("Couldn't load this proposal. Try again in a moment.");
  }

  if (!proposal || !session || !canAccess(session, proposal.employerId)) notFound();
  const {
    internName, initials, photoUrl, presence, projectName, projectTimezone, projectDown, preference, hasLaptop, completable, interview, meetingOpen, offer, currency, place, state, confirmingCgpa, sendNewHref, skills, score, shownFeeMinor, fee, ratings, flexible, ist, ft, rawFt, strip, breakdown, timeline,
  } = await loadEmployerProposalView(proposal);
  const profileHref = `/employer/intern/${encodeURIComponent(proposal.internId)}`;

  const hasActions = state.canWithdraw || state.canEdit || isActiveHire(proposal);
  const actionsBody = (
    <>
      {state.canEdit && ft ? (
        // A full-time offer is edited in the same form it was sent from (Edit offer on the list lands here with ?edit=1).
        <FullTimeOfferButton
          employerId={proposal.employerId}
          candidate={internName}
          label="Edit offer"
          className="w-full justify-center"
          defaultOpen={edit === "1"}
          editing={{
            proposalId: proposal.id,
            initial: {
              jobTitle: offer.roleTitle,
              jobMode: ft.jobMode || "remote",
              jobLocationCity: String(rawFt.jobLocationCity ?? ""),
              jobLocationState: String(rawFt.jobLocationState ?? ""),
              timezone: ft.timezone || "Asia/Kolkata",
              shiftFrom: ft.shiftFrom || "09:00",
              shiftTo: ft.shiftTo || "18:00",
              ctcCurrency: currency,
              annualCtc: ft.annualCtcMinor ? String(ft.annualCtcMinor / 100) : "",
              startDate: ft.startDate ?? "",
            },
          }}
        />
      ) : null}
      {state.canEdit && !ft ? (
        <ProposalOfferForm
          proposalId={proposal.id}
          defaultOpen={edit === "1"}
          preference={preference}
          currency={currency}
          place={place}
          perHireMinor={shownFeeMinor}
          fee={fee}
          projectTimezone={projectTimezone}
          driveDiscountPercent={offer.driveDiscountPercent}
          shortOnly={score > 0 && score < 6}
          hasLaptop={hasLaptop}
          initial={{
            roleTitle: offer.roleTitle,
            duration: offer.duration,
            startDate: offer.startDate ?? undefined,
            weeklySchedule: offer.weeklySchedule,
            hourlyRateMinor: offer.hourlyRateMinor,
            paidLeavesPerMonth: offer.paidLeavesPerMonth,
            message: offer.jd,
            additionalInfo: offer.additionalInfo,
            mode: offer.mode,
            city: offer.city,
            state: offer.state,
            officeDays: offer.officeDays ?? undefined,
            homeDays: offer.homeDays ?? undefined,
            shiftFrom: offer.shiftFrom,
            shiftTo: offer.shiftTo,
            timezone: offer.timezone,
            laptop: offer.laptop,
          }}
        />
      ) : null}
      <ProposalActions
        proposalId={proposal.id}
        status={proposal.status}
        canPay={false}
        canWithdraw={state.canWithdraw}
      />
      {completable ? <CompleteInternshipButton proposalId={proposal.id} className="w-full justify-center" /> : null}
      {isActiveHire(proposal) && !ft ? (
        <Link href="/employer/timesheets" className={buttonClass({ variant: "outline", block: true })}>
          <Clock className="size-4" aria-hidden />
          Timesheets
        </Link>
      ) : null}
    </>
  );

  return (
    <ProposalView
      proposalId={proposal.id}
      avatar={<ProposalAvatar photoUrl={photoUrl} initials={initials} presence={presence} />}
      internName={internName}
      profileHref={profileHref}
      projectName={projectName}
      title={offer.roleTitle || projectName || "Proposal"}
      state={state}
      offer={offer}
      score={score}
      strip={strip}
      breakdownLines={breakdown.lines}
      flexible={flexible}
      ist={ist}
      skills={skills}
      ratings={ratings}
      timeline={timeline}
      sendNewHref={sendNewHref}
      bookMeeting={
        projectDown ? null : (
          <BookMeetingButton internId={proposal.internId} projectId={proposal.projectId} projectName={projectName} candidateLabel={internName} meetingOpen={meetingOpen} className="max-sm:w-full" />
        )
      }
      takedown={projectDown ? <TakedownBanner projects={[{ id: projectDown.id, name: projectName ?? "This project", reason: projectDown.reason }]} /> : null}
      notices={
        <>
          <CgpaNotice proposalId={proposal.id} state={state} canConfirm={confirmingCgpa} />
          <ExpiredNotice state={state} />
        </>
      }
      interview={
        interview
          ? {
              when: formatSlotTime(new Date(meetingTime(interview) ?? 0), projectZone(projectTimezone, interview.timezone)),
              join: (
                <JoinMeetingButton interviewId={interview.id} ready={Boolean(interview.meetingLink)} variant="outline" interview={serializeJoinInput(interview)} serverNow={new Date().toISOString()} zone={projectZone(projectTimezone, interview.timezone)} />
              ),
            }
          : null
      }
      actions={hasActions ? { heading: isActiveHire(proposal) ? "Hire" : state.expiredReason ? "Close this offer" : "Change this offer", body: actionsBody } : null}
    />
  );
}
