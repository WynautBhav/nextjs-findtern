import { sql } from "drizzle-orm";
import { pgTable, text, varchar, boolean, integer, numeric, timestamp, jsonb, uniqueIndex, index, check, primaryKey } from "drizzle-orm/pg-core";
// --------------------------------------------------
// User (Intern) Schema
// --------------------------------------------------
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  countryCode: text("country_code").notNull().default("+91"),
  phoneNumber: text("phone_number").notNull(),
  password: text("password").notNull(),
  agreedToTerms: boolean("agreed_to_terms").notNull().default(false),
  // Which version of the terms this account last accepted (src/lib/terms.ts), and when. Null = never.
  termsAcceptedVersion: text("terms_accepted_version"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  // intern | employee
  role: text("role").notNull().default("intern"),
  // Admin-controlled marketplace visibility. `live` interns appear in the
  // public directory and employer search; `hidden` keeps the account active
  // but removes it from discovery without deleting anything.
  profileVisibility: text("profile_visibility").notNull().default("live"),
  bannedAt: timestamp("banned_at"),
  banReason: text("ban_reason"),
  bannedBy: varchar("banned_by"),
  // Account standing (migration 0046): set while an admin has the account on hold. Nothing is deleted; see lib/moderation/strikes.ts.
  frozenAt: timestamp("frozen_at"),
  frozenReason: text("frozen_reason"),
  // Migration 0047: a frozen intern with a running hire may be let keep working (lib/account-restriction.ts); all four clear on unfreeze.
  workExemptAt: timestamp("work_exempt_at"),
  workExemptBy: varchar("work_exempt_by"),
  workDecisionAt: timestamp("work_decision_at"),
  workReviewNotifiedAt: timestamp("work_review_notified_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  usersCountryPhoneUnique: uniqueIndex("users_country_phone_unique").on(t.countryCode, t.phoneNumber),
  usersCreatedAtIdx: index("users_created_at_idx").on(t.createdAt),
  usersVisibilityIdx: index("users_profile_visibility_idx").on(t.profileVisibility),
}));

export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  subjectType: text("subject_type").notNull(),
  subjectId: varchar("subject_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const emailOtps = pgTable("email_otps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  subjectType: text("subject_type").notNull(),
  subjectId: varchar("subject_id").notNull(),
  otpHash: text("otp_hash").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type User = typeof users.$inferSelect;

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertPasswordResetToken = typeof passwordResetTokens.$inferInsert;

export type EmailOtp = typeof emailOtps.$inferSelect;
export type InsertEmailOtp = typeof emailOtps.$inferInsert;

// --------------------------------------------------
// Employer / Company Schema
// --------------------------------------------------
export const employers = pgTable("employers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  companyName: text("company_name").notNull(),
  companyEmail: text("company_email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  countryCode: text("country_code").notNull().default("+91"),
  phoneNumber: text("phone_number").notNull(),
  password: text("password").notNull(),
  passwordChangedAt: timestamp("password_changed_at").defaultNow(),
  agreedToTerms: boolean("agreed_to_terms").notNull().default(false),
  // Which version of the terms this account last accepted (src/lib/terms.ts), and when. Null = never.
  termsAcceptedVersion: text("terms_accepted_version"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  logoUrl: text("logo_url"),
  websiteUrl: text("website_url"),
  companySize: text("company_size"),
  country: text("country"),
  city: text("city"),
  state: text("state"),
  /** Billing PIN code; decides the GST place of supply (CGST+SGST vs IGST). */
  billingPincode: text("billing_pincode"),
  primaryContactName: text("primary_contact_name"),
  primaryContactRole: text("primary_contact_role"),
  escalationContactName: text("escalation_contact_name"),
  escalationContactEmail: text("escalation_contact_email"),
  escalationContactCountryCode: text("escalation_contact_country_code"),
  escalationContactPhone: text("escalation_contact_phone"),
  escalationContactRole: text("escalation_contact_role"),
  bankName: text("bank_name"),
  accountNumber: text("account_number"),
  accountHolderName: text("account_holder_name"),
  ifscCode: text("ifsc_code"),
  swiftCode: text("swift_code"),
  gstNumber: text("gst_number"),
  internationalFteStatus: text("international_fte_status").notNull().default("none"),
  internationalFteAppliedAt: timestamp("international_fte_applied_at"),
  internationalFteApprovedAt: timestamp("international_fte_approved_at"),
  setupCompleted: boolean("setup_completed").notNull().default(false),
  onboardingCompleted: boolean("onboarding_completed").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  // Account standing (migration 0046), as on users.
  frozenAt: timestamp("frozen_at"),
  frozenReason: text("frozen_reason"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  employersCountryPhoneUnique: uniqueIndex("employers_country_phone_unique").on(t.countryCode, t.phoneNumber),
}));

export type Employer = typeof employers.$inferSelect;

// --------------------------------------------------
// Admin Roles (RBAC)
// --------------------------------------------------

export const adminRoles = pgTable("admin_roles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type AdminRole = typeof adminRoles.$inferSelect;
export type InsertAdminRole = typeof adminRoles.$inferInsert;

// --------------------------------------------------
// Admin Schema (for /admin/login)
// --------------------------------------------------
export const admins = pgTable("admins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  name: text("name"),
  role: text("role").default("admin"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type Admin = typeof admins.$inferSelect;

// --------------------------------------------------
// Website CMS
// --------------------------------------------------

export const websiteSlider = pgTable("website_slider", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  imageUrl: text("image_url"),
  ctaText: text("cta_text"),
  ctaHref: text("cta_href"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteSliderItem = typeof websiteSlider.$inferSelect;
export type InsertWebsiteSliderItem = typeof websiteSlider.$inferInsert;

export const websiteBlogPosts = pgTable("website_blog_posts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  excerpt: text("excerpt"),
  coverImageUrl: text("cover_image_url"),
  bannerImageUrl: text("banner_image_url"),
  body: text("body").notNull(),
  status: text("status").notNull().default("draft"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteBlogPost = typeof websiteBlogPosts.$inferSelect;
export type InsertWebsiteBlogPost = typeof websiteBlogPosts.$inferInsert;

export const websiteFeaturedSkills = pgTable("website_featured_skills", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  iconClass: text("icon_class"),
  metaText: text("meta_text"),
  resourceCount: integer("resource_count").notNull().default(0),
  href: text("href"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteFeaturedSkill = typeof websiteFeaturedSkills.$inferSelect;
export type InsertWebsiteFeaturedSkill = typeof websiteFeaturedSkills.$inferInsert;

export const websiteHappyFaces = pgTable("website_happy_faces", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  quote: text("quote").notNull(),
  title: text("title").notNull(),
  name: text("name").notNull(),
  company: text("company").notNull(),
  avatarUrl: text("avatar_url"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteHappyFace = typeof websiteHappyFaces.$inferSelect;
export type InsertWebsiteHappyFace = typeof websiteHappyFaces.$inferInsert;

export const websitePartners = pgTable("website_partners", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  logoUrl: text("logo_url").notNull(),
  href: text("href"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsitePartner = typeof websitePartners.$inferSelect;
export type InsertWebsitePartner = typeof websitePartners.$inferInsert;

export const websitePlans = pgTable("website_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  priceText: text("price_text"),
  subtitle: text("subtitle"),
  features: jsonb("features").$type<string[]>().default([]),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsitePlan = typeof websitePlans.$inferSelect;
export type InsertWebsitePlan = typeof websitePlans.$inferInsert;

// --------------------------------------------------
// Pricing Plans (Admin editable, region-aware)
// --------------------------------------------------
export const pricingPlans = pgTable("pricing_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  slug: text("slug").notNull(),
  displayName: text("display_name").notNull(),
  region: text("region"), // null = global, 'IN' = India specific
  currency: text("currency").notNull().default("INR"),
  priceHourlyMinor: integer("price_hourly_minor").notNull().default(0), // stored in minor units (paise/cents)
  perHireChargeMinor: integer("per_hire_charge_minor").notNull().default(0),
  internshipDuration: text("internship_duration"),
  features: jsonb("features").$type<string[]>().default([]),
  /** The ✓ / ✗ list shown on the plan card. Separate from `features`, whose
   *  three positional entries drive the comparison table rows. */
  featureList: jsonb("feature_list").$type<{ label: string; included: boolean }[]>().notNull().default([]),
  /** Struck-through "was" prices. Null means no strikethrough is shown. */
  compareAtHourlyMinor: integer("compare_at_hourly_minor"),
  compareAtPerHireMinor: integer("compare_at_per_hire_minor"),
  isFeatured: boolean("is_featured").notNull().default(false),
  gstApplicable: boolean("gst_applicable").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type PricingPlan = typeof pricingPlans.$inferSelect;
export type InsertPricingPlan = typeof pricingPlans.$inferInsert;

/** Admin-editable platform values (fees, toggles). One row per key. */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: varchar("updated_by"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type PlatformSetting = typeof platformSettings.$inferSelect;

/** Sensitive admin actions (impersonation, contact edits), append-only. */
export const adminAuditLog = pgTable("admin_audit_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId: varchar("admin_id").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: varchar("target_id"),
  meta: jsonb("meta").$type<Record<string, unknown>>().default({}),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  adminAuditLogCreatedIdx: index("admin_audit_log_created_idx").on(t.createdAt),
}));

export type AdminAuditLog = typeof adminAuditLog.$inferSelect;

/**
 * Master data follow-ups (0057, statuses 0058). A log, never edited: each Call 1 / Call 2 tick or undo inserts a row and
 * the newest row per call wins; older rows are the history. target_type: student | employer | college. status: call_1 |
 * call_2 | call_1_undone | call_2_undone (lib/admin/follow-ups.ts). The Nudge mark is derived from admin nudges, never
 * stored here. admin_id is the admin who wrote it, as on admin_audit_log.
 */
export const adminFollowUps = pgTable("admin_follow_ups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  status: text("status").notNull(),
  note: text("note"),
  adminId: varchar("admin_id").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  /** The day the call happened, as the admin set it (migration 0059). NULL = createdAt. */
  calledAt: timestamp("called_at"),
}, (t) => ({
  adminFollowUpsTargetIdx: index("admin_follow_ups_target_idx").on(t.targetType, t.targetId, t.createdAt),
}));

export type AdminFollowUp = typeof adminFollowUps.$inferSelect;

/**
 * Why an offer was withdrawn (migration 0059): required from the employer, optional for staff. Admin-only: its own table so
 * no candidate-facing read of a proposal row carries it. One row per proposal.
 */
export const proposalWithdrawals = pgTable("proposal_withdrawals", {
  proposalId: varchar("proposal_id").primaryKey(),
  reason: text("reason").notNull(),
  byRole: text("by_role").notNull(),
  byId: varchar("by_id").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Sessions ended by logout. The cookie is self-contained, so a copied one is refused by sid until it would have expired. */
export const revokedSessions = pgTable("revoked_sessions", {
  sid: text("sid").primaryKey(),
  exp: timestamp("exp", { withTimezone: true }).notNull(),
}, (t) => ({
  revokedSessionsExpIdx: index("revoked_sessions_exp_idx").on(t.exp),
}));

export const websiteFaqs = pgTable("website_faqs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  category: text("category").notNull(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteFaq = typeof websiteFaqs.$inferSelect;
export type InsertWebsiteFaq = typeof websiteFaqs.$inferInsert;

export const websiteTerms = pgTable("website_terms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  bodyHtml: text("body_html").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type WebsiteTerms = typeof websiteTerms.$inferSelect;
export type InsertWebsiteTerms = typeof websiteTerms.$inferInsert;

export const internTerms = pgTable("intern_terms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  bodyHtml: text("body_html").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type InternTerms = typeof internTerms.$inferSelect;
export type InsertInternTerms = typeof internTerms.$inferInsert;

export const internNonDisclosureClauses = pgTable("intern_non_disclosure_clauses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  bodyHtml: text("body_html").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type InternNonDisclosureClause = typeof internNonDisclosureClauses.$inferSelect;
export type InsertInternNonDisclosureClause = typeof internNonDisclosureClauses.$inferInsert;

export const employerTerms = pgTable("employer_terms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  bodyHtml: text("body_html").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type EmployerTerms = typeof employerTerms.$inferSelect;
export type InsertEmployerTerms = typeof employerTerms.$inferInsert;

export const contactMessages = pgTable("contact_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  countryCode: text("country_code"),
  queryType: text("query_type"),
  subject: text("subject"),
  message: text("message").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export type ContactMessage = typeof contactMessages.$inferSelect;
export type InsertContactMessage = typeof contactMessages.$inferInsert;

// --------------------------------------------------
// Google OAuth Tokens (Employer Calendar / Meet)
// --------------------------------------------------
export const employerGoogleTokens = pgTable("employer_google_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull().unique(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  scope: text("scope"),
  tokenType: text("token_type"),
  expiryDate: timestamp("expiry_date"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type EmployerGoogleToken = typeof employerGoogleTokens.$inferSelect;
// Projects Schema
// --------------------------------------------------
export const projects = pgTable("projects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  projectName: text("project_name").notNull(),
  skills: jsonb("skills").$type<string[]>().default([]),
  scopeOfWork: text("scope_of_work"),
  fullTimeOffer: boolean("full_time_offer").default(false),
  locationType: text("location_type"), // onsite, hybrid, remote
  preferredLocations: jsonb("preferred_locations").$type<string[]>().default([]),
  pincode: text("pincode"),
  city: text("city"),
  state: text("state"),
  timezone: text("timezone"),
  status: text("status").default("active"),
  rejectionReason: text("rejection_reason"),
  submittedAt: timestamp("submitted_at"),
  publishedAt: timestamp("published_at"),
  description: text("description"),
  /** Admin take-down, separate from `status`. */
  takenDownAt: timestamp("taken_down_at"),
  takenDownBy: varchar("taken_down_by"),
  takenDownReason: text("taken_down_reason"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  projectsEmployerIdx: index("projects_employer_id_idx").on(t.employerId),
}));

export type Project = typeof projects.$inferSelect;

export const countryCodes = [
  { code: "+91", country: "IN", flag: "IN" },
  { code: "+1", country: "US", flag: "US" },
  { code: "+44", country: "UK", flag: "GB" },
  { code: "+61", country: "AU", flag: "AU" },
  { code: "+49", country: "DE", flag: "DE" },
  { code: "+33", country: "FR", flag: "FR" },
  { code: "+81", country: "JP", flag: "JP" },
  { code: "+86", country: "CN", flag: "CN" },
  { code: "+65", country: "SG", flag: "SG" },
  { code: "+971", country: "AE", flag: "AE" },
] as const;

export const companySizes = [
  { value: "1-10", label: "1-10 employees" },
  { value: "11-50", label: "11-50 employees" },
  { value: "51-200", label: "51-200 employees" },
  { value: "201-500", label: "201-500 employees" },
  { value: "501-1000", label: "501-1000 employees" },
  { value: "1000+", label: "1000+ employees" },
] as const;

// Bug sheet 7, S1 r81: three options, labelled "Up to 60/90/180 days".
// Stored under the legacy keys (DB-09): the legacy employer select, its
// scope normaliser and the legacy admin scope filter only know
// short-term / medium-term / long-term / not-sure, so writing those keeps a
// rollback readable. Rows this build wrote before (upto-60/90/180) and the
// legacy "not-sure" still display and edit through `scopeValue`.
export const scopeOfWorkOptions = [
  { value: "short-term", label: "Up to 60 days" },
  { value: "medium-term", label: "Up to 90 days" },
  { value: "long-term", label: "Up to 180 days" },
] as const;

const SCOPE_ALIASES: Record<string, string> = {
  "upto-60": "short-term",
  "upto-90": "medium-term",
  "upto-180": "long-term",
  short: "short-term",
  medium: "medium-term",
  long: "long-term",
};

/**
 * The option value for any stored scope (current, earlier-build or legacy
 * spelling), or "" when it maps to none of the three (blank, "not-sure", free
 * text). An edit form starts on this, so "not decided" must be picked again.
 */
export function scopeValue(value: string | null | undefined): string {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return "";
  const key = SCOPE_ALIASES[v] ?? v;
  return scopeOfWorkOptions.some((o) => o.value === key) ? key : "";
}

/** Display label for any stored scope value, current or legacy. */
export function scopeLabel(value: string | null | undefined): string {
  if (!value) return "Not set";
  const key = scopeValue(value);
  if (key) return scopeOfWorkOptions.find((o) => o.value === key)!.label;
  return /^not[-_ ]?sure$/i.test(value.trim()) ? "Not decided" : value;
}

export const timezones = [
  // UTC / Global
  { value: "UTC", label: "UTC" },
  { value: "Etc/UTC", label: "Etc/UTC" },
  { value: "Etc/GMT", label: "Etc/GMT" },

  // Asia (India + nearby)
  { value: "Asia/Kolkata", label: "Asia/Kolkata (Recommended for India)" },
  { value: "Asia/Karachi", label: "Asia/Karachi" },
  { value: "Asia/Dhaka", label: "Asia/Dhaka" },
  { value: "Asia/Kathmandu", label: "Asia/Kathmandu" },
  { value: "Asia/Colombo", label: "Asia/Colombo" },
  { value: "Asia/Dubai", label: "Asia/Dubai" },
  { value: "Asia/Muscat", label: "Asia/Muscat" },
  { value: "Asia/Riyadh", label: "Asia/Riyadh" },
  { value: "Asia/Qatar", label: "Asia/Qatar" },
  { value: "Asia/Kuwait", label: "Asia/Kuwait" },
  { value: "Asia/Tehran", label: "Asia/Tehran" },
  { value: "Asia/Baghdad", label: "Asia/Baghdad" },
  { value: "Asia/Jerusalem", label: "Asia/Jerusalem" },
  { value: "Asia/Amman", label: "Asia/Amman" },
  { value: "Asia/Beirut", label: "Asia/Beirut" },
  { value: "Asia/Damascus", label: "Asia/Damascus" },
  { value: "Asia/Istanbul", label: "Asia/Istanbul" },
  { value: "Asia/Tbilisi", label: "Asia/Tbilisi" },
  { value: "Asia/Yerevan", label: "Asia/Yerevan" },
  { value: "Asia/Baku", label: "Asia/Baku" },
  { value: "Asia/Kabul", label: "Asia/Kabul" },
  { value: "Asia/Tashkent", label: "Asia/Tashkent" },
  { value: "Asia/Almaty", label: "Asia/Almaty" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo" },
  { value: "Asia/Seoul", label: "Asia/Seoul" },
  { value: "Asia/Shanghai", label: "Asia/Shanghai" },
  { value: "Asia/Hong_Kong", label: "Asia/Hong_Kong" },
  { value: "Asia/Taipei", label: "Asia/Taipei" },
  { value: "Asia/Singapore", label: "Asia/Singapore" },
  { value: "Asia/Kuala_Lumpur", label: "Asia/Kuala_Lumpur" },
  { value: "Asia/Jakarta", label: "Asia/Jakarta" },
  { value: "Asia/Bangkok", label: "Asia/Bangkok" },
  { value: "Asia/Ho_Chi_Minh", label: "Asia/Ho_Chi_Minh" },
  { value: "Asia/Manila", label: "Asia/Manila" },

  // Europe
  { value: "Europe/London", label: "Europe/London" },
  { value: "Europe/Paris", label: "Europe/Paris" },
  { value: "Europe/Berlin", label: "Europe/Berlin" },
  { value: "Europe/Rome", label: "Europe/Rome" },
  { value: "Europe/Madrid", label: "Europe/Madrid" },
  { value: "Europe/Amsterdam", label: "Europe/Amsterdam" },
  { value: "Europe/Brussels", label: "Europe/Brussels" },
  { value: "Europe/Vienna", label: "Europe/Vienna" },
  { value: "Europe/Zurich", label: "Europe/Zurich" },
  { value: "Europe/Stockholm", label: "Europe/Stockholm" },
  { value: "Europe/Oslo", label: "Europe/Oslo" },
  { value: "Europe/Copenhagen", label: "Europe/Copenhagen" },
  { value: "Europe/Helsinki", label: "Europe/Helsinki" },
  { value: "Europe/Warsaw", label: "Europe/Warsaw" },
  { value: "Europe/Prague", label: "Europe/Prague" },
  { value: "Europe/Budapest", label: "Europe/Budapest" },
  { value: "Europe/Athens", label: "Europe/Athens" },
  { value: "Europe/Bucharest", label: "Europe/Bucharest" },
  { value: "Europe/Sofia", label: "Europe/Sofia" },
  { value: "Europe/Kiev", label: "Europe/Kiev" },
  { value: "Europe/Moscow", label: "Europe/Moscow" },
  { value: "Europe/Lisbon", label: "Europe/Lisbon" },
  { value: "Europe/Dublin", label: "Europe/Dublin" },
  { value: "Europe/Reykjavik", label: "Europe/Reykjavik" },

  // America
  { value: "America/New_York", label: "America/New_York" },
  { value: "America/Chicago", label: "America/Chicago" },
  { value: "America/Denver", label: "America/Denver" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles" },
  { value: "America/Phoenix", label: "America/Phoenix" },
  { value: "America/Anchorage", label: "America/Anchorage" },
  { value: "America/Toronto", label: "America/Toronto" },
  { value: "America/Vancouver", label: "America/Vancouver" },
  { value: "America/Mexico_City", label: "America/Mexico_City" },
  { value: "America/Bogota", label: "America/Bogota" },
  { value: "America/Lima", label: "America/Lima" },
  { value: "America/Santiago", label: "America/Santiago" },
  { value: "America/Argentina/Buenos_Aires", label: "America/Argentina/Buenos_Aires" },
  { value: "America/Sao_Paulo", label: "America/Sao_Paulo" },
  { value: "America/Havana", label: "America/Havana" },
  { value: "America/Panama", label: "America/Panama" },
  { value: "America/Jamaica", label: "America/Jamaica" },

  // Australia & Pacific
  { value: "Australia/Sydney", label: "Australia/Sydney" },
  { value: "Australia/Melbourne", label: "Australia/Melbourne" },
  { value: "Australia/Brisbane", label: "Australia/Brisbane" },
  { value: "Australia/Perth", label: "Australia/Perth" },
  { value: "Australia/Adelaide", label: "Australia/Adelaide" },
  { value: "Australia/Darwin", label: "Australia/Darwin" },
  { value: "Pacific/Auckland", label: "Pacific/Auckland" },
  { value: "Pacific/Fiji", label: "Pacific/Fiji" },
  { value: "Pacific/Guam", label: "Pacific/Guam" },
  { value: "Pacific/Honolulu", label: "Pacific/Honolulu" },

  // Africa
  { value: "Africa/Cairo", label: "Africa/Cairo" },
  { value: "Africa/Johannesburg", label: "Africa/Johannesburg" },
  { value: "Africa/Nairobi", label: "Africa/Nairobi" },
  { value: "Africa/Lagos", label: "Africa/Lagos" },
  { value: "Africa/Accra", label: "Africa/Accra" },
  { value: "Africa/Casablanca", label: "Africa/Casablanca" },
  { value: "Africa/Algiers", label: "Africa/Algiers" },
  { value: "Africa/Tunis", label: "Africa/Tunis" },
] as const;
// Interviews Schema
// --------------------------------------------------

export const interviews = pgTable("interviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  internId: varchar("intern_id").notNull(),
  projectId: varchar("project_id"),
  status: text("status").notNull().default("pending"),
  slot1: timestamp("slot1"),
  slot2: timestamp("slot2"),
  slot3: timestamp("slot3"),
  selectedSlot: integer("selected_slot"),
  timezone: text("timezone"),
  meetingLink: text("meeting_link"),
  calendarEventId: text("calendar_event_id"),
  notes: text("notes"),
  /** First time the employer pressed Join in the app; null for legacy rows and until then. */
  employerJoinedAt: timestamp("employer_joined_at"),
  /** Who made the standing offer; the other side picks or counters (migration 0043). Legacy rows are the employer's. */
  proposedBy: text("proposed_by").notNull().default("employer"),
  /** 1 = first offer; each counter is +1 (max 3). */
  round: integer("round").notNull().default(1),
  /** The standing offer lapses here (earliest slot - 2 h); null on legacy rows. */
  respondBy: timestamp("respond_by"),
  cancelledBy: text("cancelled_by"),
  cancelReason: text("cancel_reason"),
  /** Opaque id behind /meet/<token>; emails carry it, never the Meet URL. */
  gateToken: text("gate_token"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  interviewsInternIdx: index("interviews_intern_id_idx").on(t.internId),
  interviewsEmployerIdx: index("interviews_employer_id_idx").on(t.employerId),
}));

export type Interview = typeof interviews.$inferSelect;
export type InsertInterview = typeof interviews.$inferInsert;

// --------------------------------------------------
// Intern Onboarding Schema
// --------------------------------------------------
export const internOnboarding = pgTable("intern_onboarding", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  linkedinUrl: text("linkedin_url"),
  pinCode: text("pin_code"),
  state: text("state"),
  city: text("city"),
  aadhaarNumber: text("aadhaar_number"),
  panNumber: text("pan_number"),
  bio: text("bio"),
  experienceJson: jsonb("experience_json").$type<unknown[]>().default([]),
  skills: jsonb("skills").$type<unknown[]>().default([]),
  locationTypes: jsonb("location_types").$type<string[]>().default([]),
  preferredLocations: jsonb("preferred_locations").$type<string[]>().default([]),
  hasLaptop: boolean("has_laptop"),
  previewSummary: text("preview_summary"),
  extraData: jsonb("extra_data").$type<Record<string, unknown>>().default({}),
  /** When the first live AI interview score was published: starts the guarantee window (migration 0062). Never overwritten. */
  aiScoreLiveAt: timestamp("ai_score_live_at", { withTimezone: true }),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  internOnboardingAadhaarUnique: uniqueIndex("intern_onboarding_aadhaar_unique").on(t.aadhaarNumber),
  internOnboardingPanUnique: uniqueIndex("intern_onboarding_pan_unique").on(t.panNumber),
  // drizzle/0036: every intern page reads this row by user_id.
  internOnboardingUserIdx: index("intern_onboarding_user_id_idx").on(t.userId),
}));

export type InternOnboarding = typeof internOnboarding.$inferSelect;

export const internPayments = pgTable("intern_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  internId: varchar("intern_id").notNull(),
  gateway: text("gateway").notNull().default("razorpay"),
  orderId: text("order_id").notNull(),
  paymentId: text("payment_id"),
  signature: text("signature"),
  amountMinor: integer("amount_minor").notNull().default(0),
  currency: text("currency").notNull().default("INR"),
  status: text("status").notNull().default("created"),
  raw: jsonb("raw").$type<Record<string, unknown>>().default({}),
  paidAt: timestamp("paid_at"),
  /** GST invoice number, assigned once at payment ("021126-124", or "FT/2026-27/0001" before 2 Nov 2026). */
  invoiceNumber: text("invoice_number").unique(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  internPaymentsInternIdx: index("intern_payments_intern_id_idx").on(t.internId),
}));

export type InternPayment = typeof internPayments.$inferSelect;
export type InsertInternPayment = typeof internPayments.$inferInsert;

export const internPayouts = pgTable("intern_payouts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  internId: varchar("intern_id").notNull(),
  amountMinor: integer("amount_minor").notNull().default(0),
  currency: text("currency").notNull().default("INR"),
  status: text("status").notNull().default("pending"),
  method: text("method").notNull().default("bank"),
  referenceId: text("reference_id"),
  notes: text("notes"),
  raw: jsonb("raw").$type<Record<string, unknown>>().default({}),
  /** "stipend" | "completion_bonus" | "payroll" (a salary paid by Findtern payroll to a USD full-time hire, drizzle/0067). Readers that mean stipends only must filter kind = 'stipend'; queues of payouts still to run must also skip 'payroll'. */
  kind: text("kind").notNull().default("stipend"),
  bonusProposalId: varchar("bonus_proposal_id"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  internPayoutsBonusUnique: uniqueIndex("intern_payouts_bonus_proposal_unique").on(t.bonusProposalId).where(sql`${t.kind} = 'completion_bonus'`),
  // drizzle/0014: without this a NULL bonus_proposal_id slips past the unique index above.
  internPayoutsBonusHasProposal: check("intern_payouts_bonus_has_proposal", sql`${t.kind} <> 'completion_bonus' OR ${t.bonusProposalId} IS NOT NULL`),
  // drizzle/0040: loadInternData reads the intern's payouts on every intern page.
  internPayoutsInternIdx: index("intern_payouts_intern_id_idx").on(t.internId),
}));

export type InternPayout = typeof internPayouts.$inferSelect;
export type InsertInternPayout = typeof internPayouts.$inferInsert;

export const employerPayments = pgTable("employer_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  gateway: text("gateway").notNull().default("razorpay"),
  orderId: text("order_id").notNull(),
  paymentId: text("payment_id"),
  signature: text("signature"),
  amountMinor: integer("amount_minor").notNull().default(0),
  currency: text("currency").notNull().default("INR"),
  status: text("status").notNull().default("created"),
  raw: jsonb("raw").$type<Record<string, unknown>>().default({}),
  paidAt: timestamp("paid_at"),
  /** GST invoice number, assigned once at payment ("021126-124", or "FT/2026-27/0001" before 2 Nov 2026). */
  invoiceNumber: text("invoice_number").unique(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  employerPaymentsEmployerIdx: index("employer_payments_employer_id_idx").on(t.employerId),
}));

export type EmployerPayment = typeof employerPayments.$inferSelect;

/**
 * Which offers an employer payment covers (migration 0061). Written with the order in the same transaction; the
 * `raw.notes.proposalIds` list stays as the gateway's copy. Foreign keys to both sides (src/lib/db/integrity.ts).
 */
export const employerPaymentProposals = pgTable("employer_payment_proposals", {
  paymentId: varchar("payment_id").notNull(),
  proposalId: varchar("proposal_id").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.paymentId, t.proposalId] }),
  proposalIdx: index("employer_payment_proposals_proposal_idx").on(t.proposalId),
}));

/**
 * One running invoice serial per Indian financial year (April-March), shared
 * by employer orders and intern fees so a number is never issued twice.
 */
export const invoiceCounters = pgTable("invoice_counters", {
  fy: text("fy").primaryKey(), // "2026-27"
  last: integer("last").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type InsertEmployerPayment = typeof employerPayments.$inferInsert;

// --------------------------------------------------
// Intern Documents Schema
// --------------------------------------------------
export const internDocuments = pgTable("intern_document", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),

  // Basic metadata for uploaded files. Actual storage (S3/local) can be configured separately.
  profilePhotoName: text("profile_photo_name"),
  profilePhotoType: text("profile_photo_type"),
  profilePhotoSize: integer("profile_photo_size"),
  introVideoName: text("intro_video_name"),
  introVideoType: text("intro_video_type"),
  introVideoSize: integer("intro_video_size"),

  aadhaarImageName: text("aadhaar_image_name"),
  aadhaarImageType: text("aadhaar_image_type"),
  aadhaarImageSize: integer("aadhaar_image_size"),

  panImageName: text("pan_image_name"),
  panImageType: text("pan_image_type"),
  panImageSize: integer("pan_image_size"),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  // drizzle/0037: every intern page reads this row by user_id.
  internDocumentsUserIdx: index("intern_document_user_id_idx").on(t.userId),
}));

export type InternDocuments = typeof internDocuments.$inferSelect;
// --------------------------------------------------
// Proposals (Employer -> Intern offers)
// --------------------------------------------------
export const proposals = pgTable("proposals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  internId: varchar("intern_id").notNull(),
  projectId: varchar("project_id").notNull(),
  interviewId: varchar("interview_id"),
  flowType: text("flow_type").notNull(), // direct | interview_first
  status: text("status").notNull().default("sent"), // PROPOSAL_STATUSES in lib/proposals.ts
  currency: text("currency").notNull().default("INR"),
  offerDetails: jsonb("offer_details").$type<Record<string, unknown>>().default({}),
  aiRatings: jsonb("ai_ratings").$type<{
    communication?: number;
    coding?: number;
    aptitude?: number;
    overall?: number;
  }>().default({}),
  skills: jsonb("skills").$type<string[]>().default([]),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  internationalFteStatus: text("international_fte_status"),
  hiredAt: timestamp("hired_at"),
  /** Set once when staff grant the completion bonus (+1 Findtern Score) for this hire. */
  completionBonusAt: timestamp("completion_bonus_at"),
  completionBonusBy: varchar("completion_bonus_by"),
  /** Set when the placement ends early (ban / left mid-way). Read null-safe. */
  endedAt: timestamp("ended_at"),
  endedReason: text("ended_reason"),
  /**
   * Campus drive pricing, stamped by the server when the offer is sent (0053; lib/college/drive-pricing.ts), never read from
   * the request: from a drive, 15% off the monthly charges and a 1% full-time fee; otherwise standard (0, 8.33). A later PPO of
   * this intern reads `ppoFeePercent` from here, so the drive rate survives the drive.
   */
  driveId: varchar("drive_id"),
  pricingTier: text("pricing_tier").notNull().default("standard"), // standard | virtual_drive
  discountPercent: integer("discount_percent").notNull().default(0),
  ppoFeePercent: numeric("ppo_fee_percent", { precision: 5, scale: 2 }).notNull().default("8.33"),
}, (t) => ({
  proposalsInternIdx: index("proposals_intern_id_idx").on(t.internId),
  proposalsEmployerIdx: index("proposals_employer_id_idx").on(t.employerId),
  proposalsProjectIdx: index("proposals_project_id_idx").on(t.projectId),
  proposalsDriveIdx: index("proposals_drive_idx").on(t.driveId).where(sql`${t.driveId} IS NOT NULL`),
}));

export type Proposal = typeof proposals.$inferSelect;

export const timesheets = pgTable("timesheets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  proposalId: varchar("proposal_id").notNull(),
  employerId: varchar("employer_id").notNull(),
  internId: varchar("intern_id").notNull(),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  status: text("status").notNull().default("draft"),
  entries: jsonb("entries").$type<unknown>().default([]),
  submittedAt: timestamp("submitted_at"),
  approvedAt: timestamp("approved_at"),
  rejectedAt: timestamp("rejected_at"),
  internNote: text("intern_note"),
  managerNote: text("manager_note"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  timesheetsProposalIdx: index("timesheets_proposal_id_idx").on(t.proposalId),
  // drizzle/0038, 0039: the intern's list and the employer's approval queue.
  timesheetsInternIdx: index("timesheets_intern_id_idx").on(t.internId),
  timesheetsEmployerIdx: index("timesheets_employer_id_idx").on(t.employerId),
}));

export type Timesheet = typeof timesheets.$inferSelect;

export const notifications = pgTable("notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  recipientType: text("recipient_type").notNull(),
  recipientId: varchar("recipient_id").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().default({}),
  dedupeKey: text("dedupe_key"),
  isRead: boolean("is_read").notNull().default(false),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  // Lets scheduled jobs insert with onConflictDoNothing() and send each
  // reminder once.
  notificationsDedupeUniq: uniqueIndex("notifications_dedupe_uniq")
    .on(t.recipientType, t.recipientId, t.dedupeKey)
    .where(sql`${t.dedupeKey} is not null`),
  notificationsRecipientIdx: index("notifications_recipient_idx").on(t.recipientId, t.recipientType, t.createdAt),
}));

export type Notification = typeof notifications.$inferSelect;

export const profileViews = pgTable("profile_views", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  internId: varchar("intern_id").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  // drizzle/0041: the reports funnel and the intern's own views.
  profileViewsInternIdx: index("profile_views_intern_id_idx").on(t.internId),
}));

export type ProfileView = typeof profileViews.$inferSelect;

export const employerSavedSearches = pgTable("employer_saved_searches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  skills: jsonb("skills").$type<string[]>().default([]),
  city: text("city"),
  state: text("state"),
  country: text("country"),
  jobMode: text("job_mode"),
  minExperience: integer("min_experience").default(0),
  maxExperience: integer("max_experience").default(0),
  minFindternScore: integer("min_findtern_score").default(0),
  maxFindternScore: integer("max_findtern_score").default(100),
  includeNoExperience: boolean("include_no_experience").default(true),
  includeNoScore: boolean("include_no_score").default(true),
  lastNotifiedAt: timestamp("last_notified_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const employerCartItems = pgTable(
  "employer_cart_items",
  {
    id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
    employerId: varchar("employer_id").notNull(),
    projectId: varchar("project_id").notNull(),
    internId: varchar("intern_id").notNull(),
    listType: text("list_type").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => ({
    employerCartItemsUnique: uniqueIndex("employer_cart_items_unique").on(
      t.employerId,
      t.projectId,
      t.internId,
      t.listType,
    ),
  }),
);

export type EmployerCartItem = typeof employerCartItems.$inferSelect;
export type InsertEmployerCartItem = typeof employerCartItems.$inferInsert;

export type EmployerSavedSearch = typeof employerSavedSearches.$inferSelect;

// --------------------------------------------------
// Promo Codes (Admin managed, usage tracking)
// --------------------------------------------------
export const promoCodes = pgTable("promo_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  description: text("description"),
  discountType: text("discount_type").notNull(), // "percentage" | "fixed"
  discountValue: integer("discount_value").notNull(), // percentage (e.g., 10 for 10%) or fixed amount in paise (legacy convention)
  maxUsages: integer("max_usages"), // null = unlimited
  usedCount: integer("used_count").notNull().default(0),
  minOrderAmountMinor: integer("min_order_amount_minor"), // minimum order amount to apply
  validFrom: timestamp("valid_from"),
  validUntil: timestamp("valid_until"),
  isActive: boolean("is_active").notNull().default(true),
  /** Where the code can be redeemed: "intern" | "employer" | "both". */
  appliesTo: text("applies_to").notNull().default("intern"),
  /** For testing (owner, 23 Nov): the same account may use this code more than once. Max uses still caps the total. */
  reusable: boolean("reusable").notNull().default(false),
  /**
   * The college this code belongs to (one code per college). Null for ordinary codes.
   * Rotation: a college code is rotated IN PLACE (update `code` on the same row), never deactivate-and-create.
   * promo_codes_college_id_unique is not filtered on is_active, so a second row for the college is refused,
   * and usages key on the row id, so usedCount and the seat cap stay continuous across a rotation.
   */
  collegeId: varchar("college_id"),
  /** Employer codes (drizzle/0068): the one product the code discounts. Null on older codes, which apply as before. */
  product: text("product"), // "hiring_fee" | "stipend" | "fulltime_conversion" | "pro"
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => ({
  promoCodesProductChk: check("promo_codes_product_check", sql`${t.product} IS NULL OR ${t.product} IN ('hiring_fee', 'stipend', 'fulltime_conversion', 'pro')`),
  promoCodesCodeCiUnique: uniqueIndex("promo_codes_code_ci_unique").on(sql`lower(btrim(${t.code}))`),
  promoCodesCollegeUnique: uniqueIndex("promo_codes_college_id_unique").on(t.collegeId).where(sql`${t.collegeId} is not null`),
}));

/** An employer promo code limited to picked employers (drizzle/0068). A code with no rows here is open to every employer. */
export const promoCodeEmployers = pgTable("promo_code_employers", {
  promoCodeId: varchar("promo_code_id").notNull().references(() => promoCodes.id, { onDelete: "cascade" }),
  employerId: varchar("employer_id").notNull().references(() => employers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  pk: primaryKey({ columns: [t.promoCodeId, t.employerId] }),
  employerIdx: index("promo_code_employers_employer_idx").on(t.employerId),
}));

export type PromoCode = typeof promoCodes.$inferSelect;
export type InsertPromoCode = typeof promoCodes.$inferInsert;

// Promo code usage tracking (to prevent reuse)
export const promoCodeUsages = pgTable("promo_code_usages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  promoCodeId: varchar("promo_code_id").notNull(),
  userId: varchar("user_id").notNull(), // intern or employer id that used the code
  orderId: varchar("order_id"), // payment/order that used this code
  discountAppliedMinor: integer("discount_applied_minor").notNull().default(0),
  /** False when the code was reusable at the time: only single-use rows are held to one per account. */
  singleUse: boolean("single_use").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => ({
  promoCodeUsagesUnique: uniqueIndex("promo_code_usages_unique").on(t.promoCodeId, t.userId).where(sql`${t.singleUse}`),
  // A reusable code counts once per order, so a payment settled twice (webhook and verify) is still one use.
  promoCodeUsagesOrderUnique: uniqueIndex("promo_code_usages_order_unique").on(t.promoCodeId, t.orderId).where(sql`NOT ${t.singleUse}`),
}));

export type PromoCodeUsage = typeof promoCodeUsages.$inferSelect;
export type InsertPromoCodeUsage = typeof promoCodeUsages.$inferInsert;
// --------------------------------------------------
// College partners + virtual drives
//
// New tables only. The legacy app never reads them, and nothing here writes a
// legacy table except `notifications` (same row shape, new `type` values).
// Access rules live in src/lib/college/access.ts; every read goes through
// src/lib/college/scope.ts.
// --------------------------------------------------

/** AISHE institutions plus colleges added by hand. A partner college has admins. */
export const colleges = pgTable("colleges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  city: text("city"),
  state: text("state"),
  /** AISHE code (C-12345 college, U-0123 university, S-1234 standalone). */
  aisheCode: text("aishe_code"),
  /** URL-safe name for the co-branded drive page. */
  slug: text("slug").notNull(),
  /** Findtern's own short code ("FT7KQ3M"), generated by us, shown to the college so students can find it. */
  code: text("code"),
  /** Lower-case domains whose verified inboxes prove membership, e.g. ["jklu.edu.in"]. */
  emailDomains: jsonb("email_domains").$type<string[]>().notNull().default([]),
  logoUrl: text("logo_url"),
  /** Paying college with a dashboard. Students of other colleges can still pick them. */
  isPartner: boolean("is_partner").notNull().default(false),
  /** Listed in the marketing "College partners" strip. */
  showOnWebsite: boolean("show_on_website").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  gstin: text("gstin"),
  bankAccountName: text("bank_account_name"),
  bankName: text("bank_name"),
  bankAccountNumber: text("bank_account_number"),
  bankIfsc: text("bank_ifsc"),
  /** Placement officer (TPO) contact: admin-only, asked when a college is added (lib/college/tpo-contact.ts). */
  tpoName: text("tpo_name"),
  tpoEmail: text("tpo_email"),
  tpoPhone: text("tpo_phone"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegesSlugUnique: uniqueIndex("colleges_slug_unique").on(t.slug),
  collegesCodeUnique: uniqueIndex("colleges_code_unique").on(t.code),
  collegesAisheUnique: uniqueIndex("colleges_aishe_unique").on(t.aisheCode).where(sql`${t.aisheCode} is not null`),
  collegesNameIdx: index("colleges_name_idx").on(t.name),
}));

export type College = typeof colleges.$inferSelect;

/** Seats a college buys up front (default 300 x 80000 paise). Marking one paid raises the college code's cap. */
export const collegeSeatBatches = pgTable("college_seat_batches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  seats: integer("seats").notNull(),
  unitPriceMinor: integer("unit_price_minor").notNull().default(80000),
  amountMinor: integer("amount_minor").notNull(),
  status: text("status").notNull().default("pending"), // pending | paid | void
  method: text("method"), // bank | upi | cheque
  referenceId: text("reference_id"),
  invoiceNumber: text("invoice_number"),
  paidAt: timestamp("paid_at"),
  /** Set when this batch backs a drive order (drizzle/0018). Drive-order batches never raise the seat cap. */
  driveOrderId: varchar("drive_order_id"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeSeatBatchesInvoiceUnique: uniqueIndex("college_seat_batches_invoice_unique").on(t.invoiceNumber),
  collegeSeatBatchesCollegeIdx: index("college_seat_batches_college_idx").on(t.collegeId, t.createdAt),
  collegeSeatBatchesDriveOrderUnique: uniqueIndex("college_seat_batches_drive_order_unique").on(t.driveOrderId).where(sql`${t.driveOrderId} IS NOT NULL`),
}));

/** College wallet ledger. Signed amounts; balance = sum. One incentive per proposal. */
export const collegeWalletEntries = pgTable("college_wallet_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  kind: text("kind").notNull(), // incentive | adjustment | payout | rollover (a debit the next order uses, drizzle/0064)
  amountMinor: integer("amount_minor").notNull(),
  proposalId: varchar("proposal_id"),
  internId: varchar("intern_id"),
  bandId: text("band_id"),
  /** The college_payouts row a `payout` debit settles (drizzle/0016). */
  payoutId: varchar("payout_id"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeWalletIncentiveUnique: uniqueIndex("college_wallet_incentive_unique").on(t.proposalId).where(sql`${t.kind} = 'incentive'`),
  // drizzle/0014: same NULL hole as intern_payouts.
  collegeWalletIncentiveHasProposal: check("college_wallet_incentive_has_proposal", sql`${t.kind} <> 'incentive' OR ${t.proposalId} IS NOT NULL`),
  // drizzle/0016: one debit per payout request, and a payout debit must name its request.
  collegeWalletPayoutUnique: uniqueIndex("college_wallet_payout_unique").on(t.payoutId).where(sql`${t.kind} = 'payout'`),
  collegeWalletPayoutHasId: check("college_wallet_payout_has_id", sql`${t.kind} <> 'payout' OR ${t.payoutId} IS NOT NULL`),
  // drizzle/0064
  collegeWalletKindCheck: check("college_wallet_kind_check", sql`${t.kind} IN ('incentive', 'adjustment', 'payout', 'rollover')`),
  collegeWalletRolloverNegative: check("college_wallet_rollover_negative", sql`${t.kind} <> 'rollover' OR ${t.amountMinor} < 0`),
  collegeWalletEntriesCollegeIdx: index("college_wallet_entries_college_idx").on(t.collegeId, t.createdAt),
}));

/** Which drive order used rolled-over bonus credit, and how much (drizzle/0064). One row per order, so a credit is consumed once. */
export const collegeRolloverUses = pgTable("college_rollover_uses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  orderId: varchar("order_id").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeRolloverUsesOrderUnique: uniqueIndex("college_rollover_uses_order_unique").on(t.orderId),
  collegeRolloverUsesCollegeIdx: index("college_rollover_uses_college_idx").on(t.collegeId),
  collegeRolloverUsesPositive: check("college_rollover_uses_amount_minor_check", sql`${t.amountMinor} > 0`),
}));

/** College payout requests. At most one open request per college; paying one writes a `payout` debit in the wallet ledger. */
export const collegePayouts = pgTable("college_payouts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  status: text("status").notNull().default("requested"), // requested | paid | rejected | failed
  requestedBy: varchar("requested_by"),
  referenceId: text("reference_id"),
  paidAt: timestamp("paid_at"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  collegePayoutsOpenUnique: uniqueIndex("college_payouts_open_unique").on(t.collegeId).where(sql`${t.status} = 'requested'`),
}));

/**
 * Timesheet surplus owed back to an employer (drizzle/0063, lib/employer-credit.ts): a paid month approved with
 * fewer hours than paid for. pending -> rolled_over (off the next payment; applied_payment_id once used) | refunded
 * (manual refund on the order that paid the month) | dismissed (reason). A part-used credit's rest is a new row (parent_id).
 */
export const employerCredits = pgTable("employer_credits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employerId: varchar("employer_id").notNull(),
  proposalId: varchar("proposal_id").notNull(),
  timesheetId: varchar("timesheet_id"),
  monthIndex: integer("month_index").notNull(),
  monthStart: text("month_start"),
  currency: text("currency").notNull(),
  hoursPaid: numeric("hours_paid", { precision: 8, scale: 2 }).notNull(),
  hoursWorked: numeric("hours_worked", { precision: 8, scale: 2 }).notNull(),
  rateMinor: integer("rate_minor").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  gstMinor: integer("gst_minor").notNull().default(0),
  status: text("status").notNull().default("pending"), // pending | rolled_over | refunded | dismissed
  parentId: varchar("parent_id"),
  resolvedBy: varchar("resolved_by"),
  resolvedAt: timestamp("resolved_at"),
  appliedPaymentId: varchar("applied_payment_id"),
  referenceId: text("reference_id"),
  reason: text("reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  employerCreditsMonthUnique: uniqueIndex("employer_credits_month_unique").on(t.proposalId, t.monthIndex).where(sql`${t.parentId} IS NULL`),
  employerCreditsEmployerIdx: index("employer_credits_employer_idx").on(t.employerId, t.status),
  employerCreditsStatusChk: check("employer_credits_status_chk", sql`${t.status} IN ('pending', 'rolled_over', 'refunded', 'dismissed')`),
  employerCreditsAmountChk: check("employer_credits_amount_chk", sql`${t.amountMinor} > 0 AND ${t.gstMinor} >= 0`),
  employerCreditsCurrencyChk: check("employer_credits_currency_chk", sql`${t.currency} IN ('INR', 'USD')`),
}));

/**
 * GST credit notes (drizzle/0065): one reverses part or all of one issued invoice (`against_kind` + `against_id`), numbered
 * CN-DDMMYY-NN from `credit_note_counters` (one serial per financial year). The GST split is stored from the original
 * invoice's buyer. Voided notes keep their number. party_id / against_id / refund_id have no foreign key (polymorphic).
 */
export const creditNoteCounters = pgTable("credit_note_counters", {
  fy: text("fy").primaryKey(), // "2026-27"
  last: integer("last").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const creditNotes = pgTable("credit_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  number: text("number").notNull(),
  fy: text("fy").notNull(),
  partyType: text("party_type").notNull(), // employer | intern | college
  partyId: varchar("party_id").notNull(),
  againstKind: text("against_kind").notNull(), // employer_payment | intern_payment | college_seat_batch
  againstId: varchar("against_id").notNull(),
  againstInvoiceNumber: text("against_invoice_number"),
  currency: text("currency").notNull(),
  /** Gross, GST included; the parts below add up to it. */
  amountMinor: integer("amount_minor").notNull(),
  baseMinor: integer("base_minor").notNull(),
  cgstMinor: integer("cgst_minor").notNull().default(0),
  sgstMinor: integer("sgst_minor").notNull().default(0),
  igstMinor: integer("igst_minor").notNull().default(0),
  reasonCode: text("reason_code").notNull(),
  reason: text("reason"),
  /** The refund this credit note documents: a raw.refunds entry id (employer order) or a payment_refunds id (intern fee). */
  refundId: varchar("refund_id"),
  employerCreditId: varchar("employer_credit_id"),
  idempotencyKey: text("idempotency_key"),
  status: text("status").notNull().default("issued"), // issued | void
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  voidReason: text("void_reason"),
  voidedBy: text("voided_by"),
  voidedAt: timestamp("voided_at"),
}, (t) => ({
  creditNotesNumberUnique: uniqueIndex("credit_notes_number_unique").on(t.number),
  creditNotesIdempotencyUnique: uniqueIndex("credit_notes_idempotency_unique").on(t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  creditNotesRefundUnique: uniqueIndex("credit_notes_refund_unique").on(t.refundId).where(sql`${t.refundId} IS NOT NULL AND ${t.status} = 'issued'`),
  creditNotesAgainstIdx: index("credit_notes_against_idx").on(t.againstKind, t.againstId),
  creditNotesPartyIdx: index("credit_notes_party_idx").on(t.partyType, t.partyId, t.createdAt),
}));

/** Placement officers. Read-only on student data; may run drives, roster and nudges. */
export const collegeAdmins = pgTable("college_admins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  /** argon2id, via src/lib/security/password.ts. Never plaintext. */
  password: text("password").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  lastLoginAt: timestamp("last_login_at"),
  // Which version of the terms this account last accepted (src/lib/terms.ts), and when. Null = never.
  termsAcceptedVersion: text("terms_accepted_version"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeAdminsEmailUnique: uniqueIndex("college_admins_email_unique").on(t.email),
}));

export type CollegeAdmin = typeof collegeAdmins.$inferSelect;

/** The college's own list of students. A match by email verifies membership. */
export const collegeRoster = pgTable("college_roster", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  /** Lower-cased. */
  email: text("email").notNull(),
  name: text("name").notNull().default(""),
  rollNo: text("roll_no"),
  /** Year of study, 1–5. */
  year: integer("year"),
  branch: text("branch"),
  /** Digits only, from the officer's list (drizzle/0050). */
  phone: text("phone"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeRosterUnique: uniqueIndex("college_roster_college_email_unique").on(t.collegeId, t.email),
}));

export type CollegeRosterRow = typeof collegeRoster.$inferSelect;

/**
 * A student's college. One per student. `claimed` = picked from the list;
 * `verified` = roster email match or a verified inbox on the college domain.
 * Only verified (or hand-included) students are shown to drive employers.
 */
export const collegeMemberships = pgTable("college_memberships", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  collegeId: varchar("college_id").notNull(),
  status: text("status").notNull().default("claimed"), // claimed | verified
  verifiedBy: text("verified_by"), // roster | email_domain | college_code | promo | drive_code | tpo
  year: integer("year"),
  branch: text("branch"),
  consentId: varchar("consent_id"),
  joinedAt: timestamp("joined_at").notNull().defaultNow(),
  /** Set when consent is withdrawn; the row stays for the audit trail. */
  leftAt: timestamp("left_at"),
  /** The last accept or restore by a placement officer or admin (src/lib/college/approvals.ts; drizzle/0050). */
  decidedAt: timestamp("decided_at"),
  decidedByType: text("decided_by_type"), // college_admin | admin
  decidedById: varchar("decided_by_id"),
}, (t) => ({
  collegeMembershipsUserUnique: uniqueIndex("college_memberships_user_unique").on(t.userId),
  collegeMembershipsCollegeIdx: index("college_memberships_college_idx").on(t.collegeId),
}));

export type CollegeMembership = typeof collegeMemberships.$inferSelect;

/**
 * "This college said no to this student" (drizzle/0050). Its own table because a student has one membership row,
 * which a later join overwrites; the denial must outlive that. While a row exists, a trigger refuses any live
 * membership of that college for that student. Deleting the row is the restore.
 */
export const collegeDenials = pgTable("college_denials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  userId: varchar("user_id").notNull(),
  decidedByType: text("decided_by_type").notNull(), // college_admin | admin
  decidedById: varchar("decided_by_id").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeDenialsCollegeUserUnique: uniqueIndex("college_denials_college_user_unique").on(t.collegeId, t.userId),
  collegeDenialsUserIdx: index("college_denials_user_idx").on(t.userId),
}));

/**
 * DPDP consent ledger. Append-only: withdrawing sets `withdrawnAt`, a new
 * grant is a new row. `noticeHash` pins the exact notice text shown.
 */
export const collegeConsents = pgTable("college_consents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  collegeId: varchar("college_id").notNull(),
  noticeVersion: text("notice_version").notNull(),
  noticeHash: text("notice_hash").notNull(),
  /** Subset of CONSENT_PURPOSES in src/lib/college/consent.ts. */
  purposes: jsonb("purposes").$type<string[]>().notNull().default([]),
  /** Student declared they are 18 or older. Under-18 needs a guardian (not built). */
  declaredAdult: boolean("declared_adult").notNull().default(false),
  grantedAt: timestamp("granted_at").notNull().defaultNow(),
  withdrawnAt: timestamp("withdrawn_at"),
  userAgent: text("user_agent"),
}, (t) => ({
  collegeConsentsUserIdx: index("college_consents_user_idx").on(t.userId),
}));

export type CollegeConsent = typeof collegeConsents.$inferSelect;

/** A virtual placement drive and its share link. Only the token's SHA-256 is stored. */
export const collegeDrives = pgTable("college_drives", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("internship"), // internship | full_time
  /** Who the drive is for (0055): tech | non_tech | any. A label only; it never changes which students are eligible. */
  audience: text("audience").notNull().default("any"),
  description: text("description"),
  startsAt: timestamp("starts_at").notNull(),
  endsAt: timestamp("ends_at").notNull(),
  /** { minCgpa?, minScore?, years?: number[], branches?: string[] } */
  eligibility: jsonb("eligibility").$type<Record<string, unknown>>().notNull().default({}),
  includeUserIds: jsonb("include_user_ids").$type<string[]>().notNull().default([]),
  excludeUserIds: jsonb("exclude_user_ids").$type<string[]>().notNull().default([]),
  /** Companies the officer invited (0051): the drive page counts who came and lists who to chase. */
  invitedEmployers: jsonb("invited_employers").$type<{ company: string; email: string; name?: string; phone?: string }[]>().notNull().default([]),
  tokenHash: text("token_hash").notNull(),
  /** Random per-link key (0056): HMAC(server secret, key) is the link token, so the officer can see the link again. Null on older drives. Never sent to the browser. */
  linkKey: text("link_key"),
  revokedAt: timestamp("revoked_at"),
  /** The paid drive order this drive runs on (drizzle/0018). */
  orderId: varchar("order_id"),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  collegeDrivesTokenUnique: uniqueIndex("college_drives_token_unique").on(t.tokenHash),
  collegeDrivesCollegeIdx: index("college_drives_college_idx").on(t.collegeId),
}));

export type CollegeDrive = typeof collegeDrives.$inferSelect;

/** An employer who opened a valid drive link while signed in. Their pass into the drive. */
export const collegeDriveEmployers = pgTable("college_drive_employers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driveId: varchar("drive_id").notNull(),
  employerId: varchar("employer_id").notNull(),
  joinedAt: timestamp("joined_at").notNull().defaultNow(),
  /** joined | exited (left early) | completed (the drive ended while in). The lock itself is read live (lib/college/campus-lock.ts). */
  status: text("status").notNull().default("joined"),
  /** link | invite | auto (signed up or in with an invited email). */
  via: text("via").notNull().default("link"),
  exitedAt: timestamp("exited_at"),
  completedAt: timestamp("completed_at"),
}, (t) => ({
  collegeDriveEmployersUnique: uniqueIndex("college_drive_employers_unique").on(t.driveId, t.employerId),
  collegeDriveEmployersEmployerIdx: index("college_drive_employers_employer_idx").on(t.employerId, t.status),
}));

export const collegeDriveShortlist = pgTable("college_drive_shortlist", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driveId: varchar("drive_id").notNull(),
  employerId: varchar("employer_id").notNull(),
  userId: varchar("user_id").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeDriveShortlistUnique: uniqueIndex("college_drive_shortlist_unique").on(t.driveId, t.employerId, t.userId),
}));

/** "Meet now / in 5 / in 10 minutes" requests inside a drive. */
export const collegeDriveMeetings = pgTable("college_drive_meetings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driveId: varchar("drive_id").notNull(),
  employerId: varchar("employer_id").notNull(),
  userId: varchar("user_id").notNull(),
  startsAt: timestamp("starts_at").notNull(),
  status: text("status").notNull().default("requested"), // requested | accepted | declined | expired | cancelled
  meetingLink: text("meeting_link"),
  calendarEventId: text("calendar_event_id"),
  respondedAt: timestamp("responded_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeDriveMeetingsUserIdx: index("college_drive_meetings_user_idx").on(t.userId, t.status),
  collegeDriveMeetingsDriveIdx: index("college_drive_meetings_drive_idx").on(t.driveId),
}));

export type CollegeDriveMeeting = typeof collegeDriveMeetings.$inferSelect;

/** Last heartbeat per student. Online = seen within ONLINE_WINDOW_MS. */
export const collegePresence = pgTable("college_presence", {
  userId: varchar("user_id").primaryKey(),
  collegeId: varchar("college_id").notNull(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
}, (t) => ({
  collegePresenceCollegeIdx: index("college_presence_college_idx").on(t.collegeId, t.lastSeenAt),
}));

/** A placement officer's chase. Rate-limited per student and kind. */
export const collegeNudges = pgTable("college_nudges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  adminId: varchar("admin_id").notNull(),
  userId: varchar("user_id").notNull(),
  kind: text("kind").notNull(), // online | offer | interview
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeNudgesUserIdx: index("college_nudges_user_idx").on(t.userId, t.kind, t.createdAt),
}));

/** Who opened a student's recording or report, and when. Append-only. */
export const collegeAuditLog = pgTable("college_audit_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  collegeId: varchar("college_id").notNull(),
  actorType: text("actor_type").notNull(), // college_admin | admin
  actorId: varchar("actor_id").notNull(),
  action: text("action").notNull(), // view_recording | view_report | export_roster | ...
  subjectUserId: varchar("subject_user_id"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  collegeAuditLogCollegeIdx: index("college_audit_log_college_idx").on(t.collegeId, t.createdAt),
}));

/** What each company did inside a campus drive, for the placement officer (0053). */
export const driveActivityLogs = pgTable("drive_activity_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driveId: varchar("drive_id").notNull(),
  collegeId: varchar("college_id").notNull(),
  employerId: varchar("employer_id").notNull(),
  /** joined_drive | viewed_candidates | shortlisted_candidate | sent_internship_offer | sent_fulltime_offer | exited_drive_early | drive_auto_completed */
  action: text("action").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  driveActivityLogsDriveIdx: index("drive_activity_logs_drive_idx").on(t.driveId, t.createdAt),
  driveActivityLogsEmployerIdx: index("drive_activity_logs_employer_idx").on(t.employerId, t.driveId, t.action),
}));

/** Web Push subscriptions (students accept instant meetings from their phone). */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  role: text("role").notNull(),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => ({
  pushSubscriptionsEndpointUnique: uniqueIndex("push_subscriptions_endpoint_unique").on(t.endpoint),
  pushSubscriptionsUserIdx: index("push_subscriptions_user_idx").on(t.userId),
}));

// Work-package schema files (docs/plans/master-plan.md): each is owned by one builder.
export * from "./schema-drive-orders.ts";
export * from "./schema-drive-import.ts";
export * from "./schema-drive-codes.ts";
export * from "./schema-outbox.ts";
export * from "./schema-refunds.ts";
export * from "./schema-messaging.ts";
export * from "./schema-listings.ts";
export * from "./schema-roster-imports.ts";
export * from "./schema-leave-requests.ts";
export * from "./schema-strikes.ts";
export * from "./schema-meeting-transcripts.ts";
export * from "./schema-meeting-gate.ts";
export * from "./schema-payroll.ts";
export * from "./schema-mail-templates.ts";
