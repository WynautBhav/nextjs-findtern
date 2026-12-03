import { formatIst } from "../format.ts";
import { feedbackOrReason, notPickedText, slotList, slotText, sourceLabel, statusText, TRACK_LABEL, zoneNote, type MeetingRow } from "./meeting-stage.ts";

export type WindowRow = { section: string; field: string; value: string };
export const WINDOW_COLUMNS = [
  { header: "Section", value: (r: WindowRow) => r.section },
  { header: "Field", value: (r: WindowRow) => r.field },
  { header: "Value", value: (r: WindowRow) => r.value },
];

const WHO: Record<string, string> = { employer: "The employer", intern: "The student", admin: "Findtern" };
const when = (v: string | null) => (v ? formatIst(v, { year: true }) : null);

/** The email and phone line a window shows under a person's name (both mandatory; a missing one says so). */
export const contactLine = (email: string | null | undefined, phone: string | null | undefined) => `${email || "No email"} · ${phone || "No phone"}`;

/** The meeting window's lines for its CSV: the same fields, in the same order and wording, as the side sheet shows them. */
export function meetingWindowRows(row: MeetingRow): WindowRow[] {
  const isCall = row.kind === "call";
  const r = (section: string, field: string, value: string | null | undefined): WindowRow => ({ section, field, value: value ?? "" });
  const list = slotList(row);
  const slots = list.length ? list.map((s) => `${slotText(s.at)}${s.picked ? " (picked)" : ""}`).join("; ") + (row.startsAt ? "" : ` · ${notPickedText(row)}`) : "No time offered";
  const zone = isCall ? "IST. Drive calls are always set in India time." : (zoneNote(row)?.replace("Meeting time zone: ", "") ?? (row.timezone ? `${row.timezone} (IST)` : "Not set, so IST"));
  const detail = feedbackOrReason(row);
  return [
    r("Meeting", "Candidate", row.candidate),
    r("Meeting", "Candidate contact", contactLine(row.candidateEmail, row.candidatePhone)),
    r("Meeting", "Company", row.company),
    r("Meeting", "Employer contact", [row.employerName, contactLine(row.employerEmail, row.employerPhone)].filter(Boolean).join(" · ")),
    r("Meeting", "Kind", `${isCall ? "Campus drive call" : `Interview${row.round ? `, round ${row.round}` : ""}`}${row.project ? ` · ${row.project}` : ""}`),
    r("Meeting", "Status", statusText(row)),
    r("Meeting", "Track", TRACK_LABEL[row.track]),
    r("Meeting", "Source", `${sourceLabel(row)}${row.driveTitle ? ` · ${row.driveTitle}` : ""}`),
    r("When", isCall ? "Call time" : "Slots offered", slots),
    r("When", "Time zone", zone),
    ...(!isCall ? [r("When", "Proposed by", row.proposedBy ? (WHO[row.proposedBy] ?? row.proposedBy) : "Not recorded"), r("When", "Respond by", when(row.respondBy) ?? "No deadline")] : []),
    r("Meeting", "Meeting link", row.meetingLink ?? "No link"),
    ...(!isCall ? [r("Meeting", "Employer joined", when(row.employerJoinedAt) ?? "Not joined")] : []),
    ...(detail ? [r("Meeting", row.stage === "completed" ? "Employer feedback" : row.stage === "withdrawn" ? "Cancellation reason" : "Reason", detail)] : []),
    r("Record", "Created", when(row.createdAt) ?? "Unknown"),
    r("Record", isCall ? "Answered" : "Last change", when(row.updatedAt) ?? "Not yet"),
    r("Record", "Stored status", row.status || "none"),
  ];
}
