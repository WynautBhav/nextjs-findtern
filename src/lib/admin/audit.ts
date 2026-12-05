import type { getDb } from "@/lib/db";

/** Anything with .insert(): the db or a transaction. */
type Executor = Pick<ReturnType<typeof getDb>, "insert">;

export type AuditEntry = {
  adminId: string;
  action: AuditAction;
  targetType?: string | null;
  targetId?: string | null;
  meta?: Record<string, unknown>;
};

/** Every action written anywhere → its human label. A test fails if a written action is missing here. */
export const AUDIT_ACTIONS = {
  "account.update": "Changed own account details",
  "impersonate.start": "Started viewing as a user, company or college",
  "impersonate.stop": "Stopped viewing as a user, company or college",
  "impersonate.college_artifact": "Opened a student's AI interview recording or report while viewing as a college",
  "export.interns": "Exported candidates",
  "export.audit_log": "Exported the audit log",
  "export.users": "Exported registered users",
  "export.payouts": "Exported payouts or employer dues",
  "export.payments": "Exported employer payments (orders and invoices)",
  "export.finance_documents": "Exported the Invoices & billing documents list",
  "export.intern_guarantee": "Exported the guaranteed internship refunds list",
  "export.intern_billing": "Exported the Intern invoices list or the Intern money report",
  "export.hired": "Exported hired candidates",
  "export.report": "Exported the Reports workbook",
  "payout.resend_email": "Resent a payout email",
  "payout.mark_paid": "Marked a payout paid",
  "pricing.update": "Edited pricing",
  "settings.update": "Edited platform settings",
  "identity.reveal": "Revealed a candidate's identity",
  "contact.update": "Edited contact details",
  "college.password_reset": "Reset a TPO password",
  "college.create": "Added a college",
  "college.update": "Edited a college",
  "college.partner_toggle": "Changed a college's partner status",
  "college.tpo_code_create": "Created a TPO code",
  "college.tpo_cap_update": "Changed a TPO seat cap",
  "college.seat_batch_create": "Created a college seat batch",
  "college.seat_batch_paid": "Marked a college seat batch paid",
  "college.seat_batch_void": "Voided a college seat batch",
  "invoice.payroll_issued": "Issued a payroll invoice",
  "payroll.created": "Created a payroll",
  "payroll.updated": "Edited a payroll",
  "payroll.deactivated": "Deactivated a payroll",
  "payroll.reactivated": "Reactivated a payroll",
  "payroll.month_recorded": "Recorded a payroll month",
  "payroll.invoice_issued": "Issued a payroll month invoice",
  "payroll.invoice_nudged": "Sent a payroll payment reminder",
  "invoice.payroll_paid": "Marked a payroll invoice paid",
  "invoice.payroll_voided": "Voided a payroll invoice",
  "invoice.manual_issued": "Issued an invoice by hand",
  "invoice.manual_paid": "Marked a hand-made invoice paid",
  "invoice.manual_voided": "Voided a hand-made invoice",
  "college.billing_update": "Edited a college's billing details",
  "college.payout_paid": "Marked a college payout paid",
  "college.bonus_paid": "Logged a college bonus payment",
  "invoice.sent": "Sent an invoice to its customer",
  "mail_template.update": "Edited the words of an automated email",
  "mail_template.reset": "Reset an automated email to its default words",
  "college.payout_reject": "Rejected a college payout request",
  "college.rollover": "Rolled a college's bonus balance over to its next order",
  "account.warn": "Warned a user or company about a confirmed breach",
  "account.freeze": "Froze an account (on hold)",
  "account.unfreeze": "Unfroze an account",
  "meeting.transcript_view": "Opened a meeting transcript",
  "meeting.review_dismiss": "Dismissed the flags on a meeting review",
  "meeting.review_warn": "Warned a party from a meeting review",
  "meeting.review_freeze": "Froze a party from a meeting review",
  "account.work_exempt_grant": "Let a frozen intern keep working on their running internship",
  "account.work_exempt_revoke": "Took back a frozen intern's permission to keep working",
  "account.work_exempt_keep_frozen": "Decided a frozen intern with a running internship stays fully frozen",
  "proposal.expired_hold": "Offer expired: the account was on hold for 14 days (automatic)",
  "college.leave_decide": "Decided a student's request to leave a college (or ended their membership)",
  "college.student_accept": "Accepted a student into a college",
  "college.student_deny": "Removed a student from a college",
  "college.student_restore": "Added a removed student back to a college",
  "college.fee_default": "Changed the default campus drive fee per student",
  "college.bank_reveal": "Revealed a college's bank account",
  "role.create": "Created a role",
  "role.update": "Edited a role",
  "role.delete": "Deleted a role",
  "staff.create": "Added a staff member",
  "staff.update": "Changed a staff member",
  "staff.delete": "Removed a staff member",
  "user.activate": "Activated a user",
  "user.deactivate": "Deactivated a user",
  "refund.create": "Created refund rows for students who got a drive seat",
  "refund.initiate": "Initiated a student refund",
  "refund.reconcile": "Refund status settled from Razorpay (automatic job)",
  "refund.webhook": "Refund status settled by a Razorpay webhook (automatic)",
  "refund.employer_recorded": "An employer order's refund recorded from Razorpay (automatic)",
  "refund.employer_manual": "Recorded a manual refund on an employer order",
  "refund.log": "Logged a candidate refund paid by bank or UPI, with its reference ID",
  "credit_note.issued": "Issued a GST credit note against an invoice",
  "credit_note.voided": "Voided a GST credit note",
  "credit.surplus_found": "A paid month was approved with fewer hours than paid for (automatic)",
  "credit.rolled_over": "Rolled a timesheet surplus over onto the company's next payment",
  "credit.refunded": "Refunded a timesheet surplus to the company",
  "credit.dismissed": "Dismissed a timesheet surplus",
  "credit.applied": "A rolled-over credit came off a company's payment (automatic)",
  "payment.duplicate_flagged": "A second payment came in for an order that was already paid (needs a refund)",
  "payment.amount_mismatch": "A payment did not match its order's amount and was not settled",
  "promo.create": "Created a promo code",
  "promo.update": "Edited a promo code",
  "promo.delete": "Deleted a promo code",
  "promo.full_waiver_created": "Created a full-waiver promo code (makes a payment free)",
  "promo.full_waiver_redeemed": "A full-waiver promo code completed a payment for free",
  "intern.activation_marked_paid": "Marked activation fee paid",
  "intern.marked_completed": "Marked an internship completed",
  "intern.completed_auto": "Internship completed automatically on final timesheet approval (no longer happens)",
  "intern.completed_by_employer": "Internship marked completed by the company",
  "intern.approval_update": "Changed a candidate's review status",
  "intern.ratings_update": "Edited a candidate's scores",
  "intern.academics_update": "Edited a candidate's education details",
  "interview.ai_link_added": "Added an AI interview link",
  "interview.link_update": "Changed an interview's meeting, AI, feedback or recording link",
  "ai_report.attach": "Published a candidate's redacted AI interview report",
  "google.drive_reset": "Reset the Google Drive connection",
  "google.connect": "Connected a Google account (calendar or Drive)",
  "proposal.admin_edit": "Edited an offer's terms as staff",
  "proposal.admin_close": "Closed an offer as staff (withdrawn, declined or expired)",
  "timesheet.decide": "Approved or rejected a timesheet as staff",
  "intern.ratings_import": "Imported candidate scores",
  "company.update": "Edited a company",
  "company.delete": "Deleted a company",
  "intern.visibility": "Changed candidate visibility",
  "intern.skills_update": "Edited a candidate's skills",
  "payout.create": "Created a stipend payout",
  "order.invoice_resent": "Re-sent an order's invoice to the company",
  "payout.update": "Edited a payout (status, bank reference or note)",
  "payout.manual_log": "Logged a stipend paid outside the app (Billing)",
  "payout.manual_update": "Edited a logged stipend (Billing)",
  "order.marked_received": "Marked an order's money received",
  "cms.create": "Added website content",
  "cms.update": "Edited website content",
  "cms.delete": "Deleted website content",
  "notification.send": "Sent a notification",
  "notification.unsend": "Undid a notification send",
  "message.mark_read": "Marked messages read or unread",
  "message.delete": "Deleted messages",
  "ndc.create": "Added a non-disclosure clause",
  "ndc.update": "Edited a non-disclosure clause",
  "ndc.delete": "Deleted a non-disclosure clause",
  "campaign.send": "Emailed drive codes to a roster",
  "campaign.resend": "Resent a drive code email",
  "drive_order.create": "Created a college drive order",
  "drive_order.paid": "Marked a college drive order paid",
  "drive_import.preview": "Previewed a drive roster import",
  "drive_import.confirm": "Confirmed a drive roster import",
  "identity_review.decide": "Decided a student identity match",
  "project.approve": "Approved an internship posting",
  "project.reject": "Rejected an internship posting",
  "project.takedown": "Took an internship posting down",
  "project.restore": "Restored a taken-down internship posting",
  "proposal.takedown_withdraw": "Offer withdrawn because its posting was taken down",
  "proposal.expired_unpaid": "Offer expired: accepted but not paid before its start date, or 14 days after a full-time acceptance (automatic)",
  "proposal.expired_no_reply": "Offer expired: no reply before its start date (automatic)",
  "interview.expired": "Interview expired: its time passed and it was never marked complete (automatic)",
  "cgpa.verified": "Verified a candidate's CGPA",
  "cgpa.marked_incorrect": "Marked a candidate's CGPA incorrect and corrected it",
  "subscription.granted": "Granted an employer subscription",
  "subscription.revoked": "Revoked an employer subscription",
  "subscription.config_updated": "Changed the employer subscription price, length or switch",
  "roster_import.purge": "Purged expired roster uploads (automatic)",
  "college.admin_create": "Created a TPO login",
  "terms.publish": "Published terms",
  "account.password_change": "Changed own password",
  "college_code.attempt": "A candidate tried a college code that did not open a college",
  "college_code.joined": "A candidate joined a college with its code",
  "college_promo.attempt": "A college-account candidate tried a promo code that was not accepted",
  "college_promo.redeemed": "A college-account candidate's fee was settled by their college's promo code",
  "account_type.switch": "A candidate switched between an individual and a college account",
  "auth.admin_login": "Signed in to the admin",
  "auth.admin_logout": "Signed out of the admin",
  "export.companies": "Exported companies",
  "export.projects": "Exported internship postings",
  "export.meetings": "Exported meetings (meeting pipeline)",
  "export.proposals": "Exported offers (proposal tracker)",
  "export.proposal_pdf": "Downloaded a proposal as PDF",
  "view.offer_as_intern": "Opened an offer as the intern sees it",
  "view.offer_as_employer": "Opened an offer as the employer sees it",
  "export.project_offers": "Exported a project's offers (Projects pop-up)",
  "export.intern_offers": "Exported a candidate's offers (Pipeline, By candidate pop-up)",
  "export.cgpa": "Exported the CGPA checks",
  "cgpa.employer_confirmed": "An employer confirmed a candidate's corrected CGPA",
  "proposal.hired": "An offer became a hire",
  "follow_up.set": "Ticked or undid a follow-up call (Master data)",
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function actionLabel(action: string): string {
  return (AUDIT_ACTIONS as Record<string, string>)[action] ?? action;
}

const SECRET_KEY = /pass(word)?|secret|token|otp|hash|cvv|pin$|api_?key|authori[sz]ation|cookie|session|credential/i;
/** Keys that hold a bank account number: "account", "bankAccountNumber", "acctNo", "iban". Not "accountHolder". */
const ACCOUNT_KEY = /(account|acct)(_?(no|num|number))?$|iban/i;
/** A parent that says "bank": a bare number/no/num under it is the account number ({ bank: { number } }). */
const BANK_PARENT = /bank|account|acct/i;
const BARE_NUMBER_KEY = /^(no|num|number)$/i;
/** "a/c 1234 5678 9012", "account no: 123456789012": an account label followed by 9-18 digits (spaces/dashes allowed). */
const LABELLED_ACCOUNT = /\b(a\/c|acc(?:oun)?t)\b[^\d\n]{0,12}((?:\d[ -]?){8,17}\d)\b/gi;

function maskAccount(v: unknown): string {
  const digits = String(v ?? "").replace(/\D/g, "");
  return digits.length > 4 ? `••••${digits.slice(-4)}` : "••••";
}

/**
 * Redacts secrets and masks account numbers, recursively. Applied on write and again on display.
 * Masking is by key only (plus an "a/c ..." label in free text): phone numbers and payout
 * references (UTR) are 9-18 digits too, and the trail must keep showing them.
 */
export function redactMeta(value: unknown, key = "", parentKey = "", inAccount = false): unknown {
  const scalar = typeof value === "string" || typeof value === "number";
  if (SECRET_KEY.test(key) && typeof value !== "boolean" && value != null) return "[hidden]";
  const accountKey = inAccount || ACCOUNT_KEY.test(key) || (BARE_NUMBER_KEY.test(key) && BANK_PARENT.test(parentKey));
  if (scalar && accountKey) return maskAccount(value);
  // An account key holding a { from, to } diff, an array or any nested object: every value inside is the number.
  if (Array.isArray(value)) return value.map((v) => redactMeta(v, key, parentKey, accountKey));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactMeta(v, k, key, accountKey)]));
  }
  if (typeof value === "string") return value.replace(LABELLED_ACCOUNT, (_m, label: string, digits: string) => `${label} ${maskAccount(digits)}`);
  return value;
}

/**
 * What an edit changed, as { field: { from, to } }, for the fields in `after`
 * that differ from `before` (Dates compare as instants, undefined as null).
 * Callers that hold both sides pass this as meta.changes so the log can show
 * "field: old → new" instead of a list of every field that was submitted.
 */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { from: unknown; to: unknown }> {
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v === undefined ? null : v);
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, next] of Object.entries(after)) {
    if (next === undefined) continue;
    const from = norm(before[k]);
    const to = norm(next);
    if (JSON.stringify(from) !== JSON.stringify(to)) out[k] = { from, to };
  }
  return out;
}

/**
 * The one way to write an audit row. With a plain db and `strict` off, a failed
 * audit is logged and never turns an already-done change into a 500. Inside a
 * transaction always pass `strict: true`: a swallowed insert error leaves the
 * Postgres transaction aborted, so COMMIT silently becomes ROLLBACK while the
 * route reports success.
 */
export async function recordAdminAudit(ex: Executor, entry: AuditEntry, opts: { strict?: boolean } = {}): Promise<void> {
  try {
    // Lazy so the pure helpers above stay importable from plain-node tests.
    const { schema } = await import("@/lib/db");
    await ex.insert(schema.adminAuditLog).values({
      adminId: entry.adminId,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId ?? null,
      meta: redactMeta(entry.meta ?? {}) as Record<string, unknown>,
    });
  } catch (err) {
    if (opts.strict) throw err;
    console.error("[audit] write failed", entry.action, err);
  }
}
