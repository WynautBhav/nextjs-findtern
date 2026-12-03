"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, Video } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { InlineEditor } from "@/components/admin/inline-control";
import { PersonLine } from "@/components/admin/person-line";
import { ProposalOfferSummary } from "@/components/admin/proposal-offer-summary";
import { ProposalStatusEditor } from "@/components/admin/proposal-status-editor";
import { StatusBadge } from "@/components/admin/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buttonClass } from "@/components/ui/button";
import { offerExportRows } from "@/lib/admin/offer-rows";
import { FEEDBACK_TAG_LINE, feedbackTextOf, normaliseNotes } from "@/lib/interview-feedback";
import { humanizeStatus } from "@/components/app/status";

/** "View" on a tracker row: the structured offer and the admin status override. */
export function ProposalDetailsButton({
  proposal,
}: {
  proposal: {
    id: string;
    status: string;
    /** The true status when the stored one is stale (an offer past its start day). */
    shownStatus?: string;
    currency: string | null;
    offerDetails: unknown;
    candidate: string;
    /** The candidate's contact: admin-only, shown under the name. */
    email: string | null;
    phone: string | null;
    companyName: string;
    projectName: string;
    flow: string;
    sentAt: string;
  };
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass({ variant: "ghost", size: "sm", className: "rounded-full px-3 hover:bg-[color:var(--admin-panel-2)] max-lg:h-11" })}>
        <Eye className="size-4" aria-hidden />
        View proposal
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader className="pr-10">
            <DialogTitle className="text-lg font-semibold text-foreground">
              {proposal.candidate} · {proposal.companyName}
            </DialogTitle>
            <DialogDescription className="text-sm text-text-subtle">
              {proposal.projectName} · {proposal.flow} · sent {proposal.sentAt}
            </DialogDescription>
            <PersonLine name={proposal.candidate} email={proposal.email} phone={proposal.phone} className="text-sm" />
            <DialogExport
              name={`proposal-${proposal.candidate}-${proposal.companyName}`}
              rows={[
                { field: "Candidate", value: proposal.candidate },
                { field: "Email", value: proposal.email ?? "" },
                { field: "Phone", value: proposal.phone ?? "" },
                { field: "Company", value: proposal.companyName },
                { field: "Project", value: proposal.projectName },
                { field: "Flow", value: proposal.flow },
                { field: "Sent", value: proposal.sentAt },
                { field: "Status", value: humanizeStatus(proposal.shownStatus ?? proposal.status) },
                ...offerExportRows(proposal.offerDetails, proposal.currency),
              ]}
              columns={[
                { header: "Field", value: (r) => r.field },
                { header: "Value", value: (r) => r.value },
              ]}
              className="mt-2 w-fit"
            />
          </DialogHeader>
          <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-admin-card)] bg-[color:var(--admin-panel-2)] p-3">
            <StatusBadge value={proposal.shownStatus ?? proposal.status} />
            <ProposalStatusEditor proposalId={proposal.id} status={proposal.status} offerDetails={proposal.offerDetails} />
          </div>
          <Link href={`/admin/proposal-tracker/${encodeURIComponent(proposal.id)}`} className="text-sm font-medium text-brand-700 hover:underline">
            Open the full proposal page (timeline and interview)
          </Link>
          <ProposalOfferSummary proposalId={proposal.id} offerDetails={proposal.offerDetails} currency={proposal.currency} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Interview notes, read-only: feedback and recording links plus the employer's written feedback. */
export function InterviewNotesButton({ title, notes, person }: { title: string; notes: string; /** The candidate the notes are about (admin-only contact line). */ person?: { name: string; email: string | null; phone: string | null } }) {
  const [open, setOpen] = useState(false);
  // The employer's feedback is one block that runs to the end (it can have several lines); the lines before
  // it are the admin's notes and links.
  const clean = normaliseNotes(notes);
  const at = clean.search(FEEDBACK_TAG_LINE);
  const lines = (at < 0 ? clean : clean.slice(0, at)).split("\n").filter((l) => l.trim());
  const employerFeedback = feedbackTextOf(clean);
  // What the window lists, one entry per card, shared by the render and the Export.
  const entries = [
    ...lines.map((line) => {
      const m = /^(feedback|recording):\s*(.*)$/i.exec(line.trim());
      return { label: m ? ({ feedback: "AI feedback", recording: "Recording" } as Record<string, string>)[m[1].toLowerCase()] : null, value: m ? m[2] : line };
    }),
    ...(employerFeedback ? [{ label: "Employer feedback" as string | null, value: employerFeedback, employer: true }] : []),
  ];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass({ variant: "ghost", size: "sm", className: "rounded-full px-3 hover:bg-[color:var(--admin-panel-2)] max-lg:h-11" })}>
        Notes
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="pr-10">
            <DialogTitle className="text-lg font-semibold text-foreground">Interview notes</DialogTitle>
            <DialogDescription className="text-sm text-text-subtle">{title}</DialogDescription>
            {person ? <PersonLine name={person.name} email={person.email} phone={person.phone} className="text-sm" /> : null}
            <DialogExport
              name={`interview-notes-${title}`}
              rows={[...(person ? [{ label: "Candidate", value: person.name }, { label: "Email", value: person.email ?? "" }, { label: "Phone", value: person.phone ?? "" }] : []), { label: "Interview", value: title }, ...entries.map((e) => ({ label: e.label ?? "Note", value: e.value }))]}
              columns={[
                { header: "Field", value: (r) => r.label },
                { header: "Value", value: (r) => r.value },
              ]}
              className="mt-2 w-fit"
            />
          </DialogHeader>
          <ul className="space-y-2 text-sm text-foreground">
            {entries.map((e, n) => (
              <li key={n} className="rounded-2xl bg-[color:var(--admin-panel-2)] px-3.5 py-2.5">
                {e.label ? <span className="block text-xs font-medium text-text-subtle">{e.label}</span> : null}
                {"employer" in e ? (
                  <span className="whitespace-pre-line break-words">{e.value}</span>
                ) : /^https?:\/\//.test(e.value) ? (
                  <a href={e.value} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-brand-700 hover:underline">
                    {e.value}
                  </a>
                ) : (
                  <span className="whitespace-pre-wrap break-words">{e.value}</span>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The meeting link, edited in the row. Saving it marks an unfinished
 * interview "scheduled" (legacy rule, ADP-07) and tells both sides.
 */
export function MeetingLinkCell({ interviewId, link, locked, awaitingSlot = false }: { interviewId: string; link: string | null; locked: boolean; awaitingSlot?: boolean }) {
  if (locked) {
    return link ? <LinkOut href={link} /> : <span className="text-sm text-text-subtle">No link</span>;
  }
  // #20: the link is created when the candidate picks a time; the server refuses one before that.
  if (awaitingSlot && !link) return <span className="text-sm text-text-subtle">Waiting for the candidate to pick a time</span>;
  return (
    <InlineEditor
      label="meeting link"
      value={{ meetingLink: link ?? "" }}
      display={
        link ? (
          <span className="inline-flex items-center gap-1 font-medium text-brand-700">
            <Video className="size-4" aria-hidden />
            Link set
          </span>
        ) : (
          <span className="text-text-subtle">Add link</span>
        )
      }
      fields={[
        {
          key: "meetingLink",
          label: "Meeting link",
          type: "text",
          placeholder: "https://meet.google.com/…",
          hint: "Saving notifies both sides.",
        },
      ]}
      request={{ url: `/api/admin/interviews/${interviewId}/meeting-link`, method: "PUT" }}
    />
  );
}

function LinkOut({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
      <Video className="size-4" aria-hidden />
      Open link
    </a>
  );
}
