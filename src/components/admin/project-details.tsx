"use client";

import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buttonClass } from "@/components/ui/button";
import { DetailRow } from "@/components/app/primitives";
import { DialogExport } from "@/components/admin/dialog-export";
import { StatusBadge } from "@/components/admin/status-badge";
import { ADMIN_PILL_SECONDARY } from "@/components/admin/surface";
import { scopeLabel, type Project } from "@/lib/db/schema";
import { formatDate } from "@/lib/format";
import { statusMeta } from "@/app/employer/projects/status";
import { engagementOf } from "@/lib/admin/projects-board-pure";

/** Read-only view of every field of a project, for the admin's company projects tab. */
export function ProjectDetailsButton({ project: p }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const list = (v: string[] | null) => (v?.length ? v.join(", ") : "-");
  // One list drives the window and its Export: `node` is the richer on-screen form of a few values.
  const status = statusMeta(p.status || "published").label;
  const rows: { label: string; text: string; node?: React.ReactNode }[] = [
    { label: "Status", text: status, node: <StatusBadge value={p.status} label={status} /> },
    ...(p.takenDownAt ? [{ label: "Taken down", text: `${formatDate(p.takenDownAt)}${p.takenDownReason ? `: ${p.takenDownReason}` : ""}` }] : []),
    ...(p.rejectionReason ? [{ label: "Rejection reason", text: p.rejectionReason }] : []),
    { label: "Skills", text: list(p.skills) },
    { label: "Work mode", text: p.locationType || "Remote", node: <span className="capitalize">{p.locationType || "Remote"}</span> },
    { label: "Onsite / preferred locations", text: list(p.preferredLocations) },
    { label: "City, state, pincode", text: [p.city, p.state, p.pincode].filter(Boolean).join(", ") || "-" },
    { label: "Timezone", text: p.timezone || "-" },
    { label: "Duration", text: scopeLabel(p.scopeOfWork) },
    { label: "Full-time after internship", text: engagementOf(p).ftAfterInternship },
    { label: "Created", text: formatDate(p.createdAt) },
    { label: "Submitted", text: p.submittedAt ? formatDate(p.submittedAt) : "-" },
    { label: "Published", text: p.publishedAt ? formatDate(p.publishedAt) : "-" },
    { label: "Last updated", text: formatDate(p.updatedAt) },
    ...(p.description ? [{ label: "Description", text: p.description }] : []),
  ];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass({ variant: "outline", size: "sm", className: ADMIN_PILL_SECONDARY })}>
        View details
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader className="pr-10">
            <DialogTitle>{p.projectName}</DialogTitle>
            <DialogDescription>Everything the company entered for this project.</DialogDescription>
            <DialogExport
              name={`project-${p.projectName}`}
              rows={rows}
              columns={[
                { header: "Field", value: (r) => r.label },
                { header: "Value", value: (r) => r.text },
              ]}
              className="mt-2 w-fit"
            />
          </DialogHeader>
          <dl className="divide-y divide-ink-200">
            {rows.filter((r) => r.label !== "Description").map((r) => (
              <DetailRow key={r.label} label={r.label} value={r.node ?? r.text} />
            ))}
          </dl>
          {p.description ? (
            <div>
              <h3 className="text-sm text-text-subtle">Description</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink-900 [overflow-wrap:anywhere]">{p.description}</p>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
