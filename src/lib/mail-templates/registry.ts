import { accountExistsTemplate } from "../account-exists-email.ts";
import { accountNoticeEmail } from "../account-notices.ts";
import { nudgeEmail } from "../admin/master-data-pure.ts";
import { driveInviteEmail } from "../college/drive-invite.ts";
import { NUDGE_EMAIL } from "../college/nudge-plan.ts";
import { driveCodeEmail, emails, type EmailContent } from "../emails.ts";
import { cgpaEmails, cgpaEmployerEmails } from "../emails/cgpa.ts";
import { standingEmails } from "../emails/standing.ts";
import { offerExpiredNoReplyEmail, offerExpiredUnpaidEmail } from "../proposal-expiry-plan.ts";
import { fieldsOf, placeholdersIn, type FieldPath } from "./core.ts";

/**
 * Admin › Mails: every automated email Findtern sends, by who receives it and why. Each entry is one wording (a variant:
 * "to the employer" and "to the candidate" of a meeting email are two), built from a realistic sample so the admin sees
 * the real email. `mail-templates/registry.test.ts` checks every builder that sends is listed here.
 */
export type MailRole = "employer" | "college" | "candidate" | "admin" | "everyone";
export type MailContext = "drive" | "billing" | "general";

export const ROLE_LABEL: Record<MailRole, string> = { employer: "Employers", college: "Colleges", candidate: "Candidates", admin: "Findtern team", everyone: "Any account" };
export const CONTEXT_LABEL: Record<MailContext, string> = { drive: "Drive nudges", billing: "Admin & invoice nudges", general: "General & transactional" };

type Def = { title: string; role: MailRole; context: MailContext; trigger: string; build: () => EmailContent; alt?: () => EmailContent };

/** `alt` is the same email from different dates and numbers: a text that changes with them is built from live data. */
const DAY = new Date("2026-12-08T04:30:00Z");
const NEXT = new Date("2026-12-09T04:30:00Z");
const s = (build: () => EmailContent, alt?: () => EmailContent) => ({ build, alt });

const DEFS: Def[] = [
  // ── Employers ──
  { title: "New proposal accepted", role: "employer", context: "general", trigger: "A candidate accepts the employer's internship offer.", ...s(() => emails.proposalDecision({ employerName: "Rohan", candidate: "A.S.", role: "Frontend intern", accepted: true, proposalId: "p1" })) },
  { title: "Proposal accepted, CGPA check", role: "employer", context: "general", trigger: "A candidate accepts, and Findtern is still checking their CGPA before payment opens.", ...s(() => emails.proposalDecision({ employerName: "Rohan", candidate: "A.S.", role: "Frontend intern", accepted: true, proposalId: "p1", cgpaPending: true })) },
  { title: "Full-time offer accepted", role: "employer", context: "general", trigger: "A candidate accepts the employer's full-time offer.", ...s(() => emails.proposalDecision({ employerName: "Rohan", candidate: "A.S.", role: "Software engineer", accepted: true, proposalId: "p1", fullTime: true, feeRate: "8.33%" })) },
  { title: "Proposal declined", role: "employer", context: "general", trigger: "A candidate declines the employer's offer.", ...s(() => emails.proposalDecision({ employerName: "Rohan", candidate: "A.S.", role: "Frontend intern", accepted: false, proposalId: "p1" })) },
  { title: "Offer expired before payment", role: "employer", context: "general", trigger: "An accepted offer reaches its start date unpaid.", ...s(() => offerExpiredUnpaidEmail({ initials: "A.S.", role: "Frontend intern", deadline: "before its start date, 8 Dec 2026", siteUrl: "https://findtern.in" })) },
  { title: "Offer expired with no reply", role: "employer", context: "general", trigger: "An offer reaches its start date with no answer from the candidate.", ...s(() => offerExpiredNoReplyEmail({ initials: "A.S.", role: "Frontend intern", deadline: "8 Dec 2026", siteUrl: "https://findtern.in" })) },
  { title: "Meeting scheduled", role: "employer", context: "general", trigger: "A call with a candidate is booked.", ...s(() => emails.meetingScheduled({ name: "Rohan", other: "A.S.", when: "Tue 8 Dec, 10:00 IST", forEmployer: true })) },
  { title: "Meeting confirmed", role: "employer", context: "general", trigger: "The candidate confirms a call time.", ...s(() => emails.meetingConfirmed({ name: "Rohan", other: "A.S.", when: "Tue 8 Dec, 10:00 IST", gateUrl: "https://findtern.in/m/1", forEmployer: true })) },
  { title: "Meeting cancelled", role: "employer", context: "general", trigger: "A booked call is cancelled by either side.", ...s(() => emails.meetingCancelled({ name: "Rohan", other: "A.S.", when: "Tue 8 Dec, 10:00 IST", reason: "Exam that day", byWho: "The candidate", forEmployer: true })) },
  { title: "Meeting request expired", role: "employer", context: "general", trigger: "A call request got no answer in time.", ...s(() => emails.meetingExpired({ name: "Rohan", other: "A.S.", forEmployer: true })) },
  { title: "Interview link ready", role: "employer", context: "general", trigger: "The video link for an interview is ready.", ...s(() => emails.interviewLinkReady({ name: "Rohan", forEmployer: true })) },
  { title: "Timesheet submitted", role: "employer", context: "general", trigger: "An intern submits a timesheet for approval.", ...s(() => emails.timesheetSubmitted({ employerName: "Rohan", candidate: "A.S.", period: "1–7 Dec 2026", timesheetId: "t1" })) },
  { title: "CGPA verified", role: "employer", context: "general", trigger: "Findtern confirms a hired candidate's CGPA.", ...s(() => cgpaEmployerEmails.verified({ candidate: "A.S.", role: "Frontend intern" })) },
  { title: "CGPA corrected", role: "employer", context: "general", trigger: "Findtern finds a candidate's CGPA was stated wrong.", ...s(() => cgpaEmployerEmails.incorrect({ candidate: "A.S.", role: "Frontend intern", proposalId: "p1" })) },
  { title: "Payment received", role: "employer", context: "billing", trigger: "An employer's payment for a hire succeeds.", ...s(() => emails.employerPaymentReceived({ employerName: "Rohan", role: "Frontend intern", amount: "₹23,600" })) },
  { title: "Invoice sent from Invoices & billing", role: "everyone", context: "billing", trigger: "An admin presses Send invoice on Invoices & billing (the invoice is attached).", ...s(() => emails.invoiceSent({ name: "Rohan", invoiceNumber: "081226-4", amount: "₹23,600" })) },
  { title: "Invoice copy", role: "employer", context: "billing", trigger: "An admin resends an invoice (Orders › Resend invoice).", ...s(() => emails.invoiceCopy({ employerName: "Rohan", invoiceNumber: "081226-4", amount: "₹23,600" })) },
  { title: "Full-time fee paid", role: "employer", context: "billing", trigger: "An employer pays the full-time hiring fee.", ...s(() => emails.fullTimeFeePaid({ employerName: "Rohan", candidate: "A.S.", role: "Software engineer", ctc: "₹9,00,000", amount: "₹88,470" })) },
  { title: "Stipend payment reminder: upcoming", role: "employer", context: "billing", trigger: "A monthly stipend payment is due in a few days.", ...s(() => emails.paymentReminder({ name: "Rohan", type: "upcoming", k: 2, amount: "₹14,250", dueOn: "10 Dec 2026", intern: "A.S." }), () => emails.paymentReminder({ name: "Rohan", type: "upcoming", k: 3, amount: "₹14,250", dueOn: "11 Dec 2026", intern: "A.S." })) },
  { title: "Stipend payment reminder: due", role: "employer", context: "billing", trigger: "A monthly stipend payment is due today.", ...s(() => emails.paymentReminder({ name: "Rohan", type: "due", k: 2, amount: "₹14,250", dueOn: "10 Dec 2026", dueToday: true, intern: "A.S." }), () => emails.paymentReminder({ name: "Rohan", type: "due", k: 3, amount: "₹14,250", dueOn: "11 Dec 2026", dueToday: true, intern: "A.S." })) },
  { title: "Stipend payment reminder: overdue", role: "employer", context: "billing", trigger: "A monthly stipend payment is past its due date.", ...s(() => emails.paymentReminder({ name: "Rohan", type: "overdue", k: 2, amount: "₹14,250", dueOn: "10 Dec 2026", intern: "A.S." }), () => emails.paymentReminder({ name: "Rohan", type: "overdue", k: 3, amount: "₹14,250", dueOn: "11 Dec 2026", intern: "A.S." })) },
  { title: "Pro plan renewal reminder", role: "employer", context: "billing", trigger: "An employer's Pro plan ends soon.", ...s(() => emails.proRenewalReminder({ name: "Rohan", endsOn: "15 Dec 2026", daysLeft: 7 }), () => emails.proRenewalReminder({ name: "Rohan", endsOn: "16 Dec 2026", daysLeft: 8 })) },
  { title: "Payroll invoice", role: "employer", context: "billing", trigger: "An admin sends a payroll month's invoice (Employers › Payroll).", ...s(() => emails.payrollInvoiceIssued({ employerName: "Rohan", invoiceNumber: "PR-081226-1", month: "Dec 2026", amount: "$5,625.00", dueOn: "15 Dec 2026" })) },
  { title: "Payroll invoice reminder", role: "employer", context: "billing", trigger: "An admin nudges an unpaid payroll invoice.", ...s(() => emails.payrollInvoiceReminder({ employerName: "Rohan", invoiceNumber: "PR-081226-1", month: "Dec 2026", amount: "$5,625.00", dueOn: "15 Dec 2026", daysOverdue: 3 }), () => emails.payrollInvoiceReminder({ employerName: "Rohan", invoiceNumber: "PR-081226-1", month: "Dec 2026", amount: "$5,625.00", dueOn: "15 Dec 2026", daysOverdue: 4 })) },
  { title: "Unused hours credit found", role: "employer", context: "billing", trigger: "A month's timesheets come in under the hours paid for.", ...s(() => emails.timesheetSurplusFound({ companyName: "Acme Labs", month: "Nov 2026", amount: "₹4,500", hours: "30" })) },
  { title: "Campus drive invitation", role: "employer", context: "drive", trigger: "A college invites a company to its campus drive.", ...s(() => driveInviteEmail({ company: "Acme Labs", collegeName: "JK Lakshmipat University", driveTitle: "Winter placements 2026", kind: "both", startsAt: DAY, endsAt: NEXT, path: "/drive/x" }), () => driveInviteEmail({ company: "Acme Labs", collegeName: "JK Lakshmipat University", driveTitle: "Winter placements 2026", kind: "both", startsAt: NEXT, endsAt: DAY, path: "/drive/x" })) },
  { title: "Account disabled", role: "employer", context: "general", trigger: "An admin deactivates a company account.", ...s(() => accountNoticeEmail({ kind: "employer", active: false, name: "Acme Labs", greetingName: "Rohan" })) },
  { title: "Account active again", role: "employer", context: "general", trigger: "An admin reactivates a company account.", ...s(() => accountNoticeEmail({ kind: "employer", active: true, name: "Acme Labs", greetingName: "Rohan" })) },

  // ── Colleges ──
  { title: "Seats paid", role: "college", context: "billing", trigger: "A college's seat purchase succeeds.", ...s(() => emails.collegeSeatsPaid({ collegeName: "JK Lakshmipat University", seats: 100, amount: "₹1,18,000", cap: 100 }), () => emails.collegeSeatsPaid({ collegeName: "JK Lakshmipat University", seats: 101, amount: "₹1,18,000", cap: 101 })) },
  { title: "Bonus withdrawal paid", role: "college", context: "billing", trigger: "Findtern pays a college's bonus (Billing › College › Log bonus payment).", ...s(() => emails.collegePayoutPaid({ collegeName: "JK Lakshmipat University", amount: "₹25,000", referenceId: "UTR123" })) },
  { title: "Bonus withdrawal rejected", role: "college", context: "billing", trigger: "An admin rejects a college's withdrawal request.", ...s(() => emails.collegePayoutRejected({ collegeName: "JK Lakshmipat University", amount: "₹25,000", reason: "Bank details do not match" })) },
  { title: "Student asked for leave", role: "college", context: "drive", trigger: "A student in the college's drive requests leave.", ...s(() => emails.collegeLeaveRequested({ collegeName: "JK Lakshmipat University", studentName: "Asha Singh", reason: "Semester exams" })) },
  { title: "Company left the drive", role: "college", context: "drive", trigger: "A company exits the college's campus drive.", ...s(() => emails.collegeDriveEmployerExited({ collegeName: "JK Lakshmipat University", driveTitle: "Winter placements 2026", company: "Acme Labs", contact: "Rohan", exitedAt: DAY, summary: { shortlisted_candidate: 4, sent_internship_offer: 2, sent_fulltime_offer: 1 } }), () => emails.collegeDriveEmployerExited({ collegeName: "JK Lakshmipat University", driveTitle: "Winter placements 2026", company: "Acme Labs", contact: "Rohan", exitedAt: NEXT, summary: { shortlisted_candidate: 5, sent_internship_offer: 3, sent_fulltime_offer: 2 } })) },
  { title: "Account disabled", role: "college", context: "general", trigger: "An admin deactivates a college's console.", ...s(() => accountNoticeEmail({ kind: "college", active: false, name: "JK Lakshmipat University", greetingName: "Priya" })) },
  { title: "Account active again", role: "college", context: "general", trigger: "An admin reactivates a college's console.", ...s(() => accountNoticeEmail({ kind: "college", active: true, name: "JK Lakshmipat University", greetingName: "Priya" })) },

  // ── Candidates ──
  { title: "Drive access code", role: "candidate", context: "drive", trigger: "A college adds a student to its drive and their code is sent.", ...s(() => driveCodeEmail({ name: "Asha", collegeName: "JK Lakshmipat University", code: "JKLU-7Q2M", validUntil: DAY }), () => driveCodeEmail({ name: "Asha", collegeName: "JK Lakshmipat University", code: "JKLU-7Q2M", validUntil: new Date("2027-01-20T04:30:00Z") })) },
  ...(Object.entries({
    online: ["Nudge: drive is live", "The placement officer asks offline students to come online."],
    offer: ["Nudge: reply to your offer", "The placement officer chases a student with an unanswered offer."],
    meeting: ["Nudge: answer the call request", "The placement officer chases a student with an unanswered call request."],
    meeting_reminder: ["Nudge: meeting booked", "The placement officer reminds a student of a booked call."],
    open_to_work: ["Nudge: turn on Open to work", "The placement officer asks a student to turn on Open to work."],
    interview: ["Nudge: take your AI interview", "The placement officer asks a student to take the AI interview."],
  } as const).map(([kind, [title, trigger]]) => ({ title, role: "candidate" as const, context: "drive" as const, trigger, ...s(() => NUDGE_EMAIL[kind as keyof typeof NUDGE_EMAIL]({ collegeName: "JK Lakshmipat University", url: "https://findtern.in/intern/dashboard" })) }))),
  { title: "New proposal", role: "candidate", context: "general", trigger: "An employer sends the candidate an internship offer.", ...s(() => emails.proposalReceived({ internName: "Asha", companyName: "Acme Labs", role: "Frontend intern", proposalId: "p1" })) },
  { title: "New proposal (college code)", role: "candidate", context: "general", trigger: "An offer reaches a candidate who joined with a college code (no guarantee).", ...s(() => emails.proposalReceived({ internName: "Asha", companyName: "Acme Labs", role: "Frontend intern", proposalId: "p1", noGuarantee: true })) },
  { title: "Unread offer reminder", role: "candidate", context: "general", trigger: "An offer stays unread in the app.", ...s(() => emails.unreadOffer({ name: "Asha", url: "https://findtern.in/intern/proposals/p1", settingsUrl: "https://findtern.in/intern/settings" })) },
  { title: "Full-time offer", role: "candidate", context: "general", trigger: "An employer sends the candidate a full-time offer.", ...s(() => emails.fullTimeOfferReceived({ internName: "Asha", companyName: "Acme Labs", role: "Software engineer", proposalId: "p1" })) },
  { title: "Proposal withdrawn", role: "candidate", context: "general", trigger: "The employer withdraws an offer.", ...s(() => emails.proposalWithdrawn({ internName: "Asha", role: "Frontend intern" })) },
  { title: "Proposal closed", role: "candidate", context: "general", trigger: "An offer is closed without a hire.", ...s(() => emails.proposalClosed({ internName: "Asha", role: "Frontend intern" })) },
  { title: "Hire confirmed", role: "candidate", context: "general", trigger: "The employer pays and the hire is confirmed.", ...s(() => emails.hireConfirmed({ internName: "Asha", companyName: "Acme Labs", role: "Frontend intern" })) },
  { title: "Interview invitation", role: "candidate", context: "general", trigger: "An employer invites the candidate to interview.", ...s(() => emails.interviewInvitation({ internName: "Asha", companyName: "Acme Labs", project: "Checkout redesign" })) },
  { title: "Call times proposed", role: "candidate", context: "general", trigger: "An employer proposes call times.", ...s(() => emails.meetingProposed({ name: "Asha", other: "Acme Labs", times: ["Tue 8 Dec, 10:00", "Wed 9 Dec, 15:00"], zone: "IST" })) },
  { title: "Call times changed", role: "candidate", context: "general", trigger: "An employer proposes new call times.", ...s(() => emails.meetingProposed({ name: "Asha", other: "Acme Labs", times: ["Tue 8 Dec, 10:00", "Wed 9 Dec, 15:00"], zone: "IST", revised: true })) },
  { title: "Meeting scheduled", role: "candidate", context: "general", trigger: "A call with an employer is booked.", ...s(() => emails.meetingScheduled({ name: "Asha", other: "Acme Labs", when: "Tue 8 Dec, 10:00 IST", forEmployer: false })) },
  { title: "Meeting confirmed", role: "candidate", context: "general", trigger: "A call time is confirmed.", ...s(() => emails.meetingConfirmed({ name: "Asha", other: "Acme Labs", when: "Tue 8 Dec, 10:00 IST", gateUrl: "https://findtern.in/m/1", forEmployer: false })) },
  { title: "Meeting cancelled", role: "candidate", context: "general", trigger: "A booked call is cancelled by either side.", ...s(() => emails.meetingCancelled({ name: "Asha", other: "Acme Labs", when: "Tue 8 Dec, 10:00 IST", reason: "Team offsite", byWho: "The employer", forEmployer: false })) },
  { title: "Meeting request expired", role: "candidate", context: "general", trigger: "A call request got no answer in time.", ...s(() => emails.meetingExpired({ name: "Asha", other: "Acme Labs", forEmployer: false })) },
  { title: "Interview link ready", role: "candidate", context: "general", trigger: "The video link for an interview is ready.", ...s(() => emails.interviewLinkReady({ name: "Asha", forEmployer: false })) },
  { title: "AI interview link", role: "candidate", context: "general", trigger: "The candidate's AI interview link is ready.", ...s(() => emails.aiInterviewLinkReady({ name: "Asha", link: "https://findtern.in/ai/1" })) },
  { title: "AI interview rescheduled", role: "candidate", context: "general", trigger: "Findtern reschedules the AI interview.", ...s(() => emails.interviewRescheduled({ name: "Asha" })) },
  { title: "AI interview reminder", role: "candidate", context: "general", trigger: "An admin sends the AI interview reminder.", ...s(() => emails.interviewReminder({ name: "Asha", pending: true, text: "Please finish your AI interview this week.", link: "https://findtern.in/ai/1" })) },
  { title: "Activation paid", role: "candidate", context: "billing", trigger: "The candidate pays the activation fee.", ...s(() => emails.activationPaid({ internName: "Asha", amount: "₹800" })) },
  { title: "Stipend transferred", role: "candidate", context: "billing", trigger: "Findtern pays the intern's monthly stipend.", ...s(() => emails.stipendTransferred({ internName: "Asha", role: "Frontend intern", amount: "₹14,250" })) },
  { title: "Completion bonus paid", role: "candidate", context: "billing", trigger: "Findtern pays the internship completion bonus.", ...s(() => emails.completionBonusPaid({ internName: "Asha", role: "Frontend intern", amount: "₹4,750" })) },
  { title: "CGPA check requested", role: "candidate", context: "general", trigger: "An accepted offer needs the candidate's CGPA proof.", ...s(() => cgpaEmails.requestedForIntern({ internName: "Asha", semester: 6, score: "8.4", scoreType: "CGPA" })) },
  { title: "CGPA verified", role: "candidate", context: "general", trigger: "Findtern confirms the candidate's CGPA.", ...s(() => cgpaEmails.verifiedForIntern({ internName: "Asha", score: "8.4", scoreType: "CGPA" })) },
  { title: "CGPA corrected", role: "candidate", context: "general", trigger: "Findtern finds the candidate's CGPA was stated wrong.", ...s(() => cgpaEmails.incorrectForIntern({ internName: "Asha", claimed: "8.4", corrected: "7.9", scoreType: "CGPA", note: "Marksheet shows 7.9" })) },
  { title: "Account disabled", role: "candidate", context: "general", trigger: "An admin deactivates a candidate account.", ...s(() => accountNoticeEmail({ kind: "intern", active: false, name: "Asha Singh", greetingName: "Asha" })) },
  { title: "Account active again", role: "candidate", context: "general", trigger: "An admin reactivates a candidate account.", ...s(() => accountNoticeEmail({ kind: "intern", active: true, name: "Asha Singh", greetingName: "Asha" })) },
  { title: "Account warning", role: "everyone", context: "general", trigger: "A strike is recorded against a candidate or an employer.", ...s(() => standingEmails.accountWarning({ name: "Asha", role: "intern", reason: "off_platform_contact" })) },
  { title: "Account on hold", role: "everyone", context: "general", trigger: "A candidate's or employer's account is frozen after strikes.", ...s(() => standingEmails.accountFrozen({ name: "Asha", role: "intern", reason: "off_platform_contact" })) },
  { title: "Account active after hold", role: "everyone", context: "general", trigger: "An admin unfreezes a candidate's or employer's account.", ...s(() => standingEmails.accountUnfrozen({ name: "Asha", role: "intern" })) },

  // ── Any account ──
  { title: "Sign-up code (candidate)", role: "everyone", context: "general", trigger: "A candidate signs up and asks for a code.", ...s(() => emails.otp({ otp: "482913", ttlMinutes: 10, forEmployer: false }), () => emails.otp({ otp: "482913", ttlMinutes: 11, forEmployer: false })) },
  { title: "Sign-up code (employer)", role: "everyone", context: "general", trigger: "An employer signs up and asks for a code.", ...s(() => emails.otp({ otp: "482913", ttlMinutes: 10, forEmployer: true }), () => emails.otp({ otp: "482913", ttlMinutes: 11, forEmployer: true })) },
  { title: "Account already exists", role: "everyone", context: "general", trigger: "Someone tries to sign up with an address that has an account.", ...s(() => accountExistsTemplate({ siteUrl: "https://findtern.in" })) },
  { title: "Password reset", role: "everyone", context: "general", trigger: "Someone asks to reset their password.", ...s(() => emails.passwordReset({ url: "https://findtern.in/reset?token=x", ttlMinutes: 30 }), () => emails.passwordReset({ url: "https://findtern.in/reset?token=x", ttlMinutes: 31 })) },
  { title: "Admin nudge", role: "everyone", context: "billing", trigger: "An admin sends a nudge from Master data (their own title and message).", ...s(() => nudgeEmail({ name: "Asha", title: "Finish your profile", message: "Two steps left.", url: "https://findtern.in/intern/dashboard" })) },

  // ── Findtern team ──
  { title: "College asked for a bonus withdrawal", role: "admin", context: "billing", trigger: "A college requests its bonus.", ...s(() => emails.collegePayoutRequested({ collegeName: "JK Lakshmipat University", amount: "₹25,000" })) },
  { title: "Pro plan ending", role: "admin", context: "billing", trigger: "An employer's Pro plan ends soon.", ...s(() => emails.proRenewalAdmin({ company: "Acme Labs", endsOn: "15 Dec 2026", daysLeft: 7 }), () => emails.proRenewalAdmin({ company: "Acme Labs", endsOn: "16 Dec 2026", daysLeft: 8 })) },
  { title: "Full-time offer sent", role: "admin", context: "general", trigger: "An employer sends a full-time offer.", ...s(() => emails.fullTimeOfferAdminAlert({ companyName: "Acme Labs", employerId: "e1", internName: "Asha Singh", internId: "i1", proposalId: "p1", jobTitle: "Software engineer", jobMode: "Remote", timezone: "IST", shiftFrom: "10:00", shiftTo: "18:00", ctcCurrency: "INR", annualCtc: 900000, offerLetterUrl: "https://findtern.in/o/1" })) },
  { title: "CGPA check due", role: "admin", context: "general", trigger: "A candidate's CGPA needs checking before payment.", ...s(() => cgpaEmails.dueForAdmin({ internName: "Asha Singh", internId: "i1", proposalId: "p1", semester: 6, score: "8.4", scoreType: "CGPA", company: "Acme Labs", role: "Frontend intern", startDate: "2026-12-15" })) },
  { title: "Frozen intern has a running hire", role: "admin", context: "general", trigger: "A frozen intern still has a running internship.", ...s(() => standingEmails.adminFrozenHire({ internName: "Asha Singh", internId: "i1", company: "Acme Labs" })) },
];

export type MailTemplate = {
  /** The variant key a send carries (template.key). */
  key: string;
  title: string;
  role: MailRole;
  context: MailContext;
  trigger: string;
  /** The sample email, ready to render. */
  sample: EmailContent;
  /** Editable texts in placeholder form. */
  fields: Record<FieldPath, string>;
  /** Texts built from live dates or numbers: shown, never editable. */
  locked: FieldPath[];
  /** The placeholders this email can use, with the sample's values. */
  vars: Record<string, string>;
};

function toTemplate(d: Def): MailTemplate {
  const sample = d.build();
  const t = sample.template;
  if (!t) throw new Error(`Mail "${d.title}" is not a template`);
  const all = fieldsOf(sample);
  const alt = d.alt?.().template?.base ?? t.base;
  // Locked: shown but not editable. A text not in placeholder form (built from data) or one that changes with the dates and numbers.
  const locked = Object.keys(all).filter((p) => !(p in t.base) || alt[p] !== t.base[p]);
  const fields = Object.fromEntries(Object.keys(all).map((p) => [p, t.base[p] ?? all[p]]));
  return { key: t.key, title: d.title, role: d.role, context: d.context, trigger: d.trigger, sample, fields, locked, vars: t.vars };
}

let list: MailTemplate[] | null = null;
export function mailTemplates(): MailTemplate[] {
  return (list ??= DEFS.map(toTemplate));
}

export const mailTemplate = (key: string): MailTemplate | undefined => mailTemplates().find((t) => t.key === key);

/** The placeholders an edit may use: the email's own. */
export const allowedPlaceholders = (t: MailTemplate): string[] => Object.keys(t.vars);
export { placeholdersIn };
