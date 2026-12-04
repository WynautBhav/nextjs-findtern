/**
 * The database's integrity rules, in one place. Migration 0061 is generated from this list (scripts/gen-integrity-sql.ts),
 * `npm run db:health` checks live data against it, and integrity.test.ts fails when a new `*_id` column is added to the
 * schema without being listed here (as a foreign key, or as a column that deliberately has none).
 *
 * Every foreign key is DEFERRABLE INITIALLY DEFERRED (checked at commit, so the order of inserts and deletes inside one
 * transaction does not matter) and added NOT VALID first, then validated when the existing rows allow it.
 */

/** NO ACTION (the default) blocks deleting a parent that still has children; the delete routes check first and say why. */
export type OnDelete = "no action" | "cascade" | "set null";

export type ForeignKey = { table: string; column: string; parent: string; onDelete?: OnDelete };

const fk = (table: string, column: string, parent: string, onDelete?: OnDelete): ForeignKey => ({ table, column, parent, ...(onDelete ? { onDelete } : {}) });

export const FOREIGN_KEYS: ForeignKey[] = [
  // Employers and their projects.
  fk("projects", "employer_id", "employers"),
  fk("employer_google_tokens", "employer_id", "employers", "cascade"),
  fk("employer_saved_searches", "employer_id", "employers", "cascade"),
  fk("employer_cart_items", "employer_id", "employers", "cascade"),
  fk("employer_cart_items", "project_id", "projects", "cascade"),
  fk("employer_cart_items", "intern_id", "users", "cascade"),
  fk("profile_views", "employer_id", "employers", "cascade"),
  fk("profile_views", "intern_id", "users", "cascade"),
  fk("intern_saved_projects", "intern_id", "users", "cascade"),
  fk("intern_saved_projects", "project_id", "projects", "cascade"),
  // Students.
  fk("intern_onboarding", "user_id", "users"),
  fk("intern_document", "user_id", "users"),
  fk("intern_payments", "intern_id", "users"),
  fk("intern_payouts", "intern_id", "users"),
  fk("intern_payouts", "bonus_proposal_id", "proposals"),
  fk("payment_refunds", "intern_payment_id", "intern_payments"),
  // Meetings, offers, hires. AI interviews point at the employers row with id 'admin'.
  fk("interviews", "employer_id", "employers"),
  fk("interviews", "intern_id", "users"),
  fk("interviews", "project_id", "projects", "set null"),
  fk("proposals", "employer_id", "employers"),
  fk("proposals", "intern_id", "users"),
  fk("proposals", "project_id", "projects"),
  fk("proposals", "interview_id", "interviews"),
  fk("proposals", "drive_id", "college_drives"),
  fk("proposal_withdrawals", "proposal_id", "proposals"),
  fk("timesheets", "proposal_id", "proposals"),
  fk("timesheets", "employer_id", "employers"),
  fk("timesheets", "intern_id", "users"),
  fk("employer_payments", "employer_id", "employers"),
  fk("employer_payment_proposals", "payment_id", "employer_payments", "cascade"),
  fk("employer_payment_proposals", "proposal_id", "proposals"),
  // Payroll (drizzle/0069).
  fk("payrolls", "employer_id", "employers"),
  fk("payrolls", "candidate_id", "users"),
  fk("payroll_months", "payroll_id", "payrolls"),
  fk("payroll_months", "invoice_payment_id", "employer_payments", "set null"),
  fk("meeting_gate_acceptances", "interview_id", "interviews"),
  fk("meeting_transcripts", "interview_id", "interviews"),
  fk("meeting_transcripts", "strike_id", "account_strikes"),
  // Messaging.
  fk("threads", "employer_id", "employers"),
  fk("threads", "intern_id", "users"),
  fk("threads", "proposal_id", "proposals"),
  fk("messages", "thread_id", "threads", "cascade"),
  // Promo codes.
  fk("promo_codes", "college_id", "colleges"),
  fk("promo_code_usages", "promo_code_id", "promo_codes"),
  fk("promo_code_employers", "promo_code_id", "promo_codes", "cascade"),
  fk("promo_code_employers", "employer_id", "employers", "cascade"),
  // Colleges.
  fk("college_admins", "college_id", "colleges"),
  fk("college_roster", "college_id", "colleges"),
  fk("college_roster_imports", "college_id", "colleges"),
  fk("college_memberships", "user_id", "users"),
  fk("college_memberships", "college_id", "colleges"),
  fk("college_memberships", "consent_id", "college_consents"),
  fk("college_consents", "user_id", "users"),
  fk("college_consents", "college_id", "colleges"),
  fk("college_denials", "user_id", "users"),
  fk("college_denials", "college_id", "colleges"),
  fk("college_leave_requests", "user_id", "users"),
  fk("college_leave_requests", "college_id", "colleges"),
  fk("college_leave_requests", "membership_id", "college_memberships"),
  fk("college_presence", "user_id", "users"),
  fk("college_presence", "college_id", "colleges"),
  fk("college_nudges", "user_id", "users"),
  fk("college_nudges", "college_id", "colleges"),
  fk("college_nudges", "admin_id", "college_admins"),
  fk("college_audit_log", "college_id", "colleges"),
  fk("college_audit_log", "subject_user_id", "users"),
  fk("college_seat_batches", "college_id", "colleges"),
  fk("college_seat_batches", "drive_order_id", "college_drive_orders"),
  fk("college_payouts", "college_id", "colleges"),
  // Timesheet surplus owed back to an employer (0063).
  fk("employer_credits", "employer_id", "employers"),
  fk("employer_credits", "proposal_id", "proposals"),
  fk("employer_credits", "timesheet_id", "timesheets", "set null"),
  fk("employer_credits", "parent_id", "employer_credits"),
  fk("employer_credits", "applied_payment_id", "employer_payments"),
  // GST credit notes (0065). The party, the invoice credited and the refund documented are in different tables by type: no key (NO_FOREIGN_KEY).
  fk("credit_notes", "employer_credit_id", "employer_credits"),
  fk("college_wallet_entries", "college_id", "colleges"),
  fk("college_wallet_entries", "proposal_id", "proposals"),
  fk("college_wallet_entries", "intern_id", "users"),
  fk("college_wallet_entries", "payout_id", "college_payouts"),
  fk("college_rollover_uses", "college_id", "colleges"),
  // Campus drives.
  fk("college_drives", "college_id", "colleges"),
  fk("college_drives", "order_id", "college_drive_orders"),
  fk("college_drive_employers", "drive_id", "college_drives"),
  fk("college_drive_employers", "employer_id", "employers"),
  fk("college_drive_shortlist", "drive_id", "college_drives"),
  fk("college_drive_shortlist", "employer_id", "employers"),
  fk("college_drive_shortlist", "user_id", "users"),
  fk("college_drive_meetings", "drive_id", "college_drives"),
  fk("college_drive_meetings", "employer_id", "employers"),
  fk("college_drive_meetings", "user_id", "users"),
  fk("drive_activity_logs", "drive_id", "college_drives"),
  fk("drive_activity_logs", "college_id", "colleges"),
  fk("drive_activity_logs", "employer_id", "employers"),
  fk("college_drive_orders", "college_id", "colleges"),
  fk("college_drive_orders", "drive_id", "college_drives"),
  fk("college_drive_orders", "seat_batch_id", "college_seat_batches"),
  fk("drive_imports", "order_id", "college_drive_orders"),
  fk("drive_roster_entries", "order_id", "college_drive_orders"),
  fk("drive_roster_entries", "import_id", "drive_imports"),
  fk("drive_roster_entries", "intern_id", "users", "set null"),
  fk("drive_codes", "order_id", "college_drive_orders"),
  fk("drive_codes", "entry_id", "drive_roster_entries"),
  fk("drive_entitlements", "code_id", "drive_codes"),
  fk("drive_entitlements", "intern_id", "users"),
  fk("drive_entitlements", "order_id", "college_drive_orders"),
  fk("drive_entitlements", "college_id", "colleges"),
  fk("drive_entitlements", "payment_id", "intern_payments"),
  fk("identity_reviews", "order_id", "college_drive_orders"),
  fk("identity_reviews", "entry_id", "drive_roster_entries"),
  fk("identity_reviews", "candidate_intern_id", "users"),
];

/**
 * `*_id` columns that deliberately have no foreign key, with the reason. A new `*_id` column must go in one of the two
 * lists, or integrity.test.ts fails.
 */
export const NO_FOREIGN_KEY: Record<string, string> = {
  // Who did it / who it is for: the id can be an intern, an employer, an admin or a college officer (a type column says which).
  "account_strikes.user_id": "intern or employer (user_type)",
  "account_strikes.admin_id": "actor",
  "account_strikes.flag_id": "external moderation flag id",
  "admin_audit_log.admin_id": "actor (admin or system)",
  "admin_audit_log.target_id": "any record (target_type)",
  "admin_follow_ups.target_id": "student, employer or college (target_type)",
  "admin_follow_ups.admin_id": "actor",
  "college_audit_log.actor_id": "college officer or admin (actor_type)",
  "college_denials.decided_by_id": "college officer or admin (decided_by_type)",
  "college_leave_requests.decided_by_id": "college officer or admin (decided_by_type)",
  "college_memberships.decided_by_id": "college officer or admin (decided_by_type)",
  "email_otps.subject_id": "intern, employer or email (subject_type)",
  "password_reset_tokens.subject_id": "intern, employer or college officer (subject_type)",
  "meeting_gate_acceptances.user_id": "intern or employer (user_type)",
  "messages.sender_id": "intern or employer",
  "notifications.recipient_id": "any account (recipient_type)",
  "notification_prefs.user_id": "intern or employer",
  "presence_minutes.user_id": "intern or employer",
  "user_presence.user_id": "intern or employer",
  "push_subscriptions.user_id": "any account (role)",
  "realtime_events.user_id": "any account",
  "promo_code_usages.user_id": "intern or employer",
  "proposal_withdrawals.by_id": "employer or admin (by_role)",
  "credit_notes.party_id": "employer, intern or college (party_type)",
  "credit_notes.against_id": "employer order, intern fee or college seat batch (against_kind)",
  "credit_notes.refund_id": "raw.refunds entry id of an employer order, or a payment_refunds id",
  // Ids from outside the database.
  "college_drive_meetings.calendar_event_id": "Google Calendar id",
  "interviews.calendar_event_id": "Google Calendar id",
  "meeting_transcripts.fireflies_id": "Fireflies id",
  "intern_payments.order_id": "payment gateway order id",
  "intern_payments.payment_id": "payment gateway payment id",
  "employer_payments.order_id": "payment gateway order id",
  "employer_payments.payment_id": "payment gateway payment id",
  "intern_payouts.reference_id": "bank transfer reference",
  "college_payouts.reference_id": "bank transfer reference",
  "employer_credits.reference_id": "bank transfer reference",
  "college_seat_batches.reference_id": "bank transfer reference",
  "college_wallet_entries.band_id": "incentive band key from settings",
  "college_rollover_uses.order_id": "a college drive order or a hand-made seat invoice (college_seat_batches)",
  "payment_refunds.gateway_refund_id": "payment gateway refund id",
  "payment_refunds.entry_id": "roster entry or order id, kept as text history",
  "promo_code_usages.order_id": "payment gateway order id",
  "email_outbox.provider_id": "mail provider id",
  // Text columns pointing at varchar ids: a type change first, out of scope for 0061.
  "email_outbox.campaign_id": "text vs varchar, needs a type change first",
  "email_outbox.entry_id": "text vs varchar, needs a type change first",
  "email_campaigns.order_id": "text vs varchar, needs a type change first",
};

/** One row per parent. Created only when the data has no duplicates (otherwise db:health lists them). */
export const UNIQUE_PER_PARENT: { table: string; column: string; name: string }[] = [
  { table: "intern_onboarding", column: "user_id", name: "intern_onboarding_user_unique" },
  { table: "intern_document", column: "user_id", name: "intern_document_user_unique" },
];

/**
 * Allowed values (compared lower-case, NULL allowed) for status-like columns: every value the code writes, plus the
 * legacy ones. Adding a status in code means adding it here and in a migration.
 */
export const ALLOWED_VALUES: { table: string; column: string; name: string; values: string[] }[] = [
  { table: "proposals", column: "status", name: "proposals_status_check", values: ["draft", "sent", "interview_scheduled", "accepted", "processing", "hired", "completed", "rejected", "withdrawn", "expired"] },
  { table: "interviews", column: "status", name: "interviews_status_check", values: ["pending", "proposed", "waiting", "sent", "scheduled", "rescheduled", "live", "completed", "missed", "no_show", "cancelled", "canceled", "declined", "rejected", "accepted", "expired"] },
  { table: "intern_payments", column: "status", name: "intern_payments_status_check", values: ["created", "pending", "paid", "failed", "cancelled", "expired", "refunded", "partially_refunded"] },
  { table: "employer_payments", column: "status", name: "employer_payments_status_check", values: ["created", "pending", "paid", "failed", "cancelled", "expired", "refunded", "partially_refunded", "void"] },
  { table: "intern_payouts", column: "status", name: "intern_payouts_status_check", values: ["pending", "paid", "completed", "failed", "cancelled"] },
  { table: "intern_payouts", column: "kind", name: "intern_payouts_kind_check", values: ["stipend", "completion_bonus", "payroll"] },
  { table: "timesheets", column: "status", name: "timesheets_status_check", values: ["draft", "submitted", "approved", "rejected"] },
  { table: "college_memberships", column: "status", name: "college_memberships_status_check", values: ["claimed", "verified"] },
  { table: "college_drive_meetings", column: "status", name: "college_drive_meetings_status_check", values: ["requested", "accepted", "declined", "expired", "cancelled"] },
];

export const fkName = (k: ForeignKey) => `${k.table}_${k.column}_fkey`;

/** True when `e` (a pg error, or a Drizzle error wrapping one) is a foreign-key violation: a delete or write that would leave a row pointing at nothing. */
export function isForeignKeyViolation(e: unknown): boolean {
  const code = (x: unknown) => (x && typeof x === "object" ? (x as { code?: unknown }).code : undefined);
  return code(e) === "23503" || code((e as { cause?: unknown } | null)?.cause) === "23503";
}
