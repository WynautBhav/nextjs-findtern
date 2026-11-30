import { and, desc, eq, ne, sql } from "drizzle-orm";
import { withInternLock } from "@/lib/intern-save-lock";
import { ID_LOCKED_MESSAGE, lockedIdField } from "@/lib/id-lock";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";
import {
  bankProblem,
  draftFromRecord,
  emptyDraft,
  formatProblems,
  isOnboarded,
  MAX_CERTIFICATE_UPLOADS,
  MAX_EXPERIENCES,
  MAX_EXTRACURRICULARS,
  MAX_MARKSHEETS,
  MAX_SKILLS,
  semesterProofErrors,
  skillsToStore,
  storedFileNames,
  storedFromDraft,
  validateProfile,
  type OnboardingDraft,
  workModes,
} from "@/lib/onboarding";
import { descriptionLimitError, MAX_EXPERIENCE_DESCRIPTION } from "@/components/intern/onboarding/description-limit";
import { readCgpaVerification } from "@/lib/cgpa-verification";
import { nextCgpaVerification } from "@/lib/cgpa-verification-flow";
import { hasCodeVerifiedMembership } from "@/lib/college/membership";
import { decideAccountType, getAccountType } from "@/lib/intern-account";
import { isInternPaid } from "@/lib/payments";
import { contactPhoneTaken, employerHasPhone } from "@/lib/onboarding-phone";
import { openToWorkPatch } from "@/lib/open-to-work";
import { sameSkills, skillsLocked } from "@/lib/skills-lock";
import { validateSkills } from "@/lib/skills-limit";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

const upload = z.object({
  name: z.string().min(1).max(300),
  originalName: z.string().max(160).optional(),
  type: z.string().max(80).default(""),
  size: z.number().int().min(0).max(50 * 1024 * 1024).default(0),
});

const qualification = z.object({
  id: z.string().max(80),
  name: z.string().max(160).default(""),
  issuer: z.string().max(160).default(""),
  completionDate: z.string().max(10).default(""),
  credentialUrl: z.string().max(500).default(""),
  uploads: z.array(upload).max(MAX_CERTIFICATE_UPLOADS).optional(),
  preset: z.string().max(10).optional(),
  level: z.string().max(80).optional(),
  status: z.string().max(20).optional(),
  scoreType: z.enum(["cgpa", "percentage", ""]).optional(),
  score: z.string().max(10).optional(),
  startDate: z.string().max(10).optional(),
});

const bodySchema = z.object({
  linkedinUrl: z.string().trim().max(300).optional(),
  city: z.string().trim().max(120).optional(),
  state: z.string().trim().max(120).optional(),
  pinCode: z.string().trim().max(10).optional(),
  emergencyPhone: z.string().max(20).optional(),
  emergencyName: z.string().max(120).optional(),
  emergencyRelation: z.string().max(40).optional(),
  // Indian numbers only, as in legacy (INT-40).
  emergencyCountryCode: z.literal("+91").optional(),
  secondPocName: z.string().max(120).optional(),
  secondPocRelation: z.string().max(40).optional(),
  secondPocPhone: z.string().max(20).optional(),
  secondPocCountryCode: z.string().regex(/^\+\d{1,4}$/).optional(),
  academics: z
    .object({
      qualificationLevel: z.string().max(40).optional(),
      institution: z.string().trim().max(200).default(""),
      degree: z.string().trim().max(120).default(""),
      branch: z.string().trim().max(120).default(""),
      // Optional so an older cached client cannot blank what it never sent.
      startYear: z.string().max(4).optional(),
      yearOfGraduation: z.string().max(4).default(""),
      status: z.string().max(20).optional(),
      scoreType: z.enum(["cgpa", "percentage", ""]).optional(),
      cgpa: z.string().max(10).default(""),
      marksheetUploads: z.array(upload).max(MAX_MARKSHEETS).optional(),
      // Current semester (null clears it) and its proofs by slot key; the slots are checked below against the semester.
      currentSemester: z.number().int().min(0).max(10).nullable().optional(), // 0 = semester not applicable
      semesterProofUploads: z.record(z.string().max(40), upload).refine((r) => Object.keys(r).length <= MAX_MARKSHEETS).optional(),
      professional: z.array(qualification).max(20).optional(),
      certifications: z.array(qualification).max(20).optional(),
    })
    .optional(),
  skills: z.array(z.string().max(80)).max(60, `Pick at most ${MAX_SKILLS} key skills.`).optional(),
  // Older clients also send a level per skill. Zod drops it here and
  // `skillsToStore` stores every skill at the default level regardless.
  skillsWithRatings: z
    .array(z.object({ name: z.string().max(80) }))
    .max(60, `Pick at most ${MAX_SKILLS} key skills.`)
    .optional(),
  experiences: z
    .array(
      z.object({
        id: z.string().max(80),
        type: z.string().max(40).default(""),
        company: z.string().trim().max(160).default(""),
        role: z.string().trim().max(160).default(""),
        from: z.string().max(10).default(""),
        to: z.string().max(10).default(""),
        current: z.boolean().default(false),
        description: z.string().max(MAX_EXPERIENCE_DESCRIPTION).default(""),
      }),
    )
    .max(MAX_EXPERIENCES)
    .optional(),
  languages: z
    .array(
      z.object({
        id: z.string().max(80),
        language: z.string().trim().max(60),
        // "Conversational" is what an older cached client sends; it saves as basic.
        level: z.enum(["Native", "Professional", "Basic", "Conversational", ""]).transform((v) => (v === "Conversational" ? "Basic" : v)),
        read: z.boolean().optional(),
        write: z.boolean().optional(),
        speak: z.boolean().optional(),
      }),
    )
    .max(20)
    .optional(),
  extracurriculars: z
    .array(
      z.object({
        id: z.string().max(80),
        activity: z.string().trim().max(160),
        level: z.enum(["Beginner", "Intermediate", "Advanced", ""]),
        category: z.string().max(60).optional(),
        description: z.string().max(500).optional(),
      }),
    )
    // Room for blank rows, which are dropped; at most ten are kept (legacy).
    .max(MAX_EXTRACURRICULARS + 10)
    .refine((rows) => rows.filter((r) => r.activity.trim()).length <= MAX_EXTRACURRICULARS, `Add at most ${MAX_EXTRACURRICULARS} activities.`)
    .optional(),
  locationTypes: z.array(z.string().max(20)).max(6).optional(),
  preferredLocations: z.array(z.string().max(120)).max(5).optional(),
  hasLaptop: z.boolean().nullable().optional(),
  openToWork: z.boolean().optional(),
  bank: z
    .object({
      accountHolderName: z.string().max(120).default(""),
      bankName: z.string().max(120).default(""),
      accountNumber: z.string().max(30).default(""),
      ifscCode: z.string().max(20).default(""),
      upiId: z.string().max(260).default(""),
    })
    .optional(),
  // Uploaded files only; a browser blob: URL is meaningless to anyone else.
  // Only our own upload endpoint; outside URLs are refused.
  // "" is what a form with no photo (or one restored from the stored avatar
  // before this field existed) sends; it means "no change", never an error.
  photoUrl: z.string().regex(/^(\/api\/intern\/avatar(\?.*)?)?$/).optional(),
  // Twelve digits on every save; the "never starts with 0 or 1" rule is a
  // submit check, so legacy rows holding such a number still save (INT-30).
  aadhaarNumber: z
    .string()
    .transform((v) => v.replace(/\s/g, ""))
    .refine((v) => v === "" || /^\d{12}$/.test(v), "Aadhaar must be 12 digits")
    .optional(),
  panNumber: z
    .string()
    .transform((v) => v.trim().toUpperCase())
    .refine((v) => v === "" || /^[A-Z]{5}\d{4}[A-Z]$/.test(v), "PAN must look like ABCDE1234F")
    .optional(),
  previewSummary: z.string().max(2000).optional(),
  ndaAccepted: z.boolean().optional(),
  /** A request, never proof: "college" is stored only while a college code backs the membership (below). */
  accountType: z.enum(["individual", "college", ""]).optional(),
  /** "Complete & Submit": every step's rules apply, not just format checks. */
  final: z.boolean().optional(),
});

type Body = z.infer<typeof bodySchema>;

/** Keys that are not part of the profile an employer sees: saving only these
 *  (Settings bank form, open-to-work switch) never needs the full rules. */
const NON_PROFILE_KEYS = new Set<keyof Body>(["bank", "openToWork", "final", "accountType"]);

/**
 * A schema issue in words a candidate can act on. Zod's own text ("Invalid
 * string: must match pattern …") was reaching the form verbatim. Messages we
 * wrote ourselves (refinements, the skills cap) pass through; anything else
 * is named by the field it is about.
 */
const FIELD_LABELS: Record<string, string> = {
  photoUrl: "Your profile photo did not save - upload it again.",
  aadhaarNumber: "Check your Aadhaar number - it should be 12 digits.",
  panNumber: "Check your PAN - it should look like ABCDE1234F.",
  emergencyCountryCode: "The emergency contact must be an Indian (+91) number.",
  secondPocCountryCode: "Pick the country code for your second contact.",
  preferredLocations: "Pick at most 5 cities.",
  linkedinUrl: "Your LinkedIn link is too long - paste just the profile address.",
  skills: "Some skills could not be saved - each skill is at most 80 characters.",
  skillsWithRatings: "Some skills could not be saved - each skill is at most 80 characters.",
  academics: "Some academic details are in the wrong format - check the Academics step.",
  experiences: "Some experience details are too long - company and role are at most 160 characters.",
  languages: "Some language details are in the wrong format - check the Languages step.",
  extracurriculars: "Some activity details are too long - the activity is at most 160 characters, what you achieved 500.",
};

/** Too many rows (the issue is on the list itself, not on one row's field). */
const LIST_CAPS: Record<string, string> = {
  skills: `Pick at most ${MAX_SKILLS} key skills.`,
  skillsWithRatings: `Pick at most ${MAX_SKILLS} key skills.`,
  experiences: `Add at most ${MAX_EXPERIENCES} experiences.`,
  extracurriculars: `Add at most ${MAX_EXTRACURRICULARS} activities.`,
  marksheetUploads: `You can keep at most ${MAX_MARKSHEETS} marksheets. Remove one.`,
  semesterProofUploads: "Too many proof photos for that semester.",
};

function friendlyIssue(issue: z.core.$ZodIssue | undefined): string {
  if (!issue) return "Some details could not be saved. Check the form and try again.";
  if (issue.code === "custom") return issue.message;
  const field = String(issue.path[0] ?? "");
  const list = String(issue.path.at(-1) ?? "");
  if (issue.code === "too_big" && issue.origin === "array" && LIST_CAPS[list]) return LIST_CAPS[list];
  return FIELD_LABELS[field] ?? "Some details could not be saved. Check the form and try again.";
}

const conflict = (error: string, step: number, field: string) =>
  NextResponse.json({ error, step, fields: { [field]: error } }, { status: 409 });

export async function POST(req: Request) {
  const guard = await requireMutation({ req, roles: ["intern"] });
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const raw: unknown = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    // An over-long description is named under its own field, with the limit.
    const tooLong = parsed.error.issues.find((i) => i.code === "too_big" && i.path[0] === "experiences" && i.path[2] === "description");
    if (tooLong) {
      const row = (raw as { experiences?: { id?: unknown }[] } | null)?.experiences?.[Number(tooLong.path[1])];
      const limit = descriptionLimitError(row?.id);
      if (limit) return NextResponse.json({ error: limit.message, step: 2, fields: { [limit.field]: limit.message } }, { status: 400 });
    }
    return NextResponse.json({ error: friendlyIssue(parsed.error.issues[0]) }, { status: 400 });
  }
  const body = parsed.data;
  const input = body as Partial<OnboardingDraft>;

  // Impossible values are refused even on a draft save; completeness is not.
  const format = formatProblems(input);
  if (format) return NextResponse.json({ error: format }, { status: 400 });
  const db = getDb();
  // One account per identity document (legacy rule). Older rows keep the
  // spaces they were typed with ("2111 4222 6333"), so compare without them.
  for (const [col, value, label] of [
    [schema.internOnboarding.aadhaarNumber, body.aadhaarNumber, "Aadhaar"],
    [schema.internOnboarding.panNumber, body.panNumber, "PAN"],
  ] as const) {
    if (!value) continue;
    const [clash] = await db
      .select({ id: schema.internOnboarding.id })
      .from(schema.internOnboarding)
      .where(and(sql`upper(regexp_replace(${col}, '[[:space:]]', '', 'g')) = ${value}`, ne(schema.internOnboarding.userId, session.uid)))
      .orderBy(...latestOnboardingOrder(schema.internOnboarding))
      .limit(1);
    if (clash) return conflict(`This ${label} number is already linked to another account.`, 0, label === "PAN" ? "panNumber" : "aadhaarNumber");
  }
  const [existing] = await db
    .select()
    .from(schema.internOnboarding)
    .where(eq(schema.internOnboarding.userId, session.uid))
    .orderBy(desc(schema.internOnboarding.createdAt))
    .limit(1);
  const saved = existing ? draftFromRecord(existing) : {};
  // A saved Aadhaar or PAN number is locked (23 Nov): a different one is refused; the same one or none is fine.
  const lockedField = lockedIdField(existing, body);
  if (lockedField) return NextResponse.json({ error: ID_LOCKED_MESSAGE, code: "id_locked", step: 0, fields: { [lockedField]: ID_LOCKED_MESSAGE } }, { status: 409 });

  // Only a number already on file may break the "never starts with 0 or 1"
  // rule (legacy rows, INT-30); a new one is checked on drafts too, or one
  // draft save would make it "the stored number" and wave it through.
  if (body.aadhaarNumber && body.aadhaarNumber !== (existing?.aadhaarNumber ?? "").replace(/\s/g, "") && /^[01]/.test(body.aadhaarNumber)) {
    const error = "Aadhaar numbers never start with 0 or 1. Check the number.";
    return NextResponse.json({ error, step: 0, fields: { aadhaarNumber: error } }, { status: 400 });
  }

  // Bank details are saved only in full. Settings never receives the stored
  // account number (only its last 4), so a blank number means "keep the one on file".
  if (body.bank) {
    if (!body.bank.accountNumber.trim()) body.bank.accountNumber = saved.bank?.accountNumber ?? "";
    const bank = bankProblem(body.bank);
    if (bank) return NextResponse.json({ error: bank, step: 0 }, { status: 400 });
  }

  // Files (certificates, marksheets): only keys this intern uploaded (the
  // upload route names them after the uploader) or ones already on their
  // record. Anything else would let a profile point at someone else's document.
  if (body.academics) {
    const known = storedFileNames((existing?.extraData as Record<string, unknown> | undefined)?.academics);
    const own = ownUploadKey(session.uid);
    const files = [
      ...(body.academics.marksheetUploads ?? []),
      ...[...(body.academics.professional ?? []), ...(body.academics.certifications ?? [])].flatMap((r) => r.uploads ?? []),
      ...Object.values(body.academics.semesterProofUploads ?? {}),
    ];
    if (files.some((u) => !known.has(u.name) && !own.test(u.name))) {
      return NextResponse.json({ error: "A file did not upload properly - upload it again.", step: 1 }, { status: 400 });
    }
  }

  // Semester and CGPA proofs: a semester with a score needs every proof slot (the semester's own N photos), on
  // drafts too, so a pending verification never starts with nothing for the admin to check. The messages are keyed
  // by the slot's field id; the form shows each under its slot.
  if (body.academics) {
    if (body.academics.currentSemester === null && readCgpaVerification(existing?.extraData).status !== "not_required") {
      const error = "Your semester is being verified and can't be removed. Change it to the right one instead.";
      return NextResponse.json({ error, step: 1, fields: { currentSemester: error } }, { status: 400 });
    }
    const merged = { ...emptyDraft().academics, ...saved.academics, ...body.academics };
    const proofErrors = semesterProofErrors(merged);
    if (Object.keys(proofErrors).length > 0) {
      return NextResponse.json({ error: Object.values(proofErrors)[0], step: 1, fields: proofErrors }, { status: 400 });
    }
  }

  // Skills: the 7 cap and the lock apply to the list that is actually stored
  // (INT-03), which comes from `skills` (or `skillsWithRatings` from an older client).
  const nextSkills = body.skills !== undefined || body.skillsWithRatings !== undefined ? skillsToStore(body) : null;
  if (nextSkills) {
    // Legacy rows above the cap may be resubmitted unchanged or reduced, never grown.
    const checked = validateSkills(nextSkills.map((s) => s.name), existing?.skills);
    if (!checked.ok) return NextResponse.json({ error: checked.error, step: 3 }, { status: 400 });
  }
  if (nextSkills && existing) {
    // Names only: levels are not part of a skill any more, so resubmitting the
    // same skills never counts as a change to a locked list.
    const current = saved.skills ?? [];
    if (!sameSkills(current, nextSkills.map((s) => s.name)) && (await skillsLocked(db, session.uid, existing.extraData))) {
      return conflict("Your skills are locked - your AI interview is based on them.", 3, "skills");
    }
  }

  const [docRow] = await db
    .select({
      pan: schema.internDocuments.panImageName,
      aadhaar: schema.internDocuments.aadhaarImageName,
      photo: schema.internDocuments.profilePhotoName,
    })
    .from(schema.internDocuments)
    .where(eq(schema.internDocuments.userId, session.uid))
    .orderBy(desc(schema.internDocuments.createdAt))
    .limit(1);
  const docs = { hasPanImage: Boolean(docRow?.pan), hasAadhaarImage: Boolean(docRow?.aadhaar), hasPhoto: Boolean(docRow?.photo) };

  // INT-04. A submitted profile is never overwritten by an incomplete one:
  // once the stored profile is onboarded (see `isOnboarded`), every save that
  // touches the profile goes through the full rules, exactly like the final
  // submit (legacy only wrote the server after every step validated). A
  // first-time intern's draft may still be saved part-way: that row is not
  // visible to employers, who only see scored, approved, open-to-work interns.
  const touchesProfile = (Object.keys(body) as (keyof Body)[]).some((k) => body[k] !== undefined && !NON_PROFILE_KEYS.has(k));
  const onboarded = isOnboarded(existing ?? null, docs);
  const fullCheck = Boolean(body.final) || (onboarded && touchesProfile);

  const [account] = await db
    .select({ countryCode: schema.users.countryCode, phoneNumber: schema.users.phoneNumber })
    .from(schema.users)
    .where(eq(schema.users.id, session.uid))
    .limit(1);

  if (fullCheck) {
    const base = emptyDraft();
    const full: OnboardingDraft = {
      ...base,
      ...saved,
      ...input,
      // Acceptance is recorded once and never withdrawn (see ndaAcceptedAt below).
      ndaAccepted: Boolean(input.ndaAccepted || (existing?.extraData as Record<string, unknown> | undefined)?.ndaAcceptedAt),
      academics: { ...base.academics, ...saved.academics, ...body.academics },
      bank: body.bank ?? saved.bank ?? base.bank,
    };
    const failed = validateProfile(full, {
      ...docs,
      storedAadhaar: existing?.aadhaarNumber ?? "",
      // "College account" has to be backed by a code; the choice itself is required further down.
      collegeVerified: await hasCodeVerifiedMembership(session.uid),
      // INT-39: the account's own number has to be a real one to submit.
      ownPhone: account?.phoneNumber ? { countryCode: account.countryCode || "+91", phoneNumber: account.phoneNumber } : null,
    });
    if (failed) {
      return NextResponse.json({ error: Object.values(failed.errors)[0], step: failed.step, fields: failed.errors }, { status: 400 });
    }
    if (account?.phoneNumber && (await employerHasPhone(db, account.countryCode || "+91", account.phoneNumber))) {
      return conflict("Your account number is already used by another account. Change it in Settings.", 0, "ownPhone");
    }
  }

  // INT-05 / INT-36: a new emergency number must not belong to anyone else.
  if (body.emergencyPhone) {
    const digits = body.emergencyPhone.replace(/\D/g, "");
    const before = (saved.emergencyPhone ?? "").replace(/\D/g, "");
    const beforeCode = saved.emergencyCountryCode || "+91";
    if (digits && (digits !== before || beforeCode !== "+91") && (await contactPhoneTaken(db, session.uid, "+91", digits))) {
      return conflict("This number is already in use on Findtern. Use a different emergency contact.", 0, "emergencyPhone");
    }
  }

  const previousExtra = (existing?.extraData ?? {}) as Record<string, unknown>;

  // Individual or college account. The browser only asks: "college" sticks only while a college code backs the
  // membership, checked here, so a hand-made request cannot claim it. The first submission needs a choice;
  // a profile submitted before the choice existed is never sent back to it.
  let accountType = getAccountType(previousExtra);
  if (body.accountType) {
    const asked = body.accountType === "college";
    const decision = decideAccountType({
      requested: body.accountType,
      current: accountType,
      codeVerified: asked && (await hasCodeVerifiedMembership(session.uid)),
      paid: asked && (await isInternPaid(session.uid)),
    });
    if (decision.ok) accountType = decision.type;
    // A draft with "college" picked but no code yet keeps what was stored; only the final submit refuses.
    else if (body.final) return NextResponse.json({ error: decision.error, step: 1, fields: { accountType: decision.error } }, { status: 400 });
  }
  if (body.final && accountType === "college" && !(await hasCodeVerifiedMembership(session.uid))) {
    const error = "Enter your college code and join, or choose Individual account.";
    return NextResponse.json({ error, step: 1, fields: { accountType: error } }, { status: 400 });
  }
  if (body.final && !onboarded && !accountType) {
    const error = "Choose Individual account or College account.";
    return NextResponse.json({ error, step: 1, fields: { accountType: error } }, { status: 400 });
  }
  const stored = storedFromDraft(input, existing ?? null);
  // A semester with a score is a claim for Findtern to verify; a changed score or semester starts it again.
  const storedAcademics = (stored.extraPatch.academics ?? null) as Record<string, unknown> | null;
  const cgpaClaim = storedAcademics
    ? nextCgpaVerification(
        previousExtra,
        {
          score: String(storedAcademics.score ?? ""),
          scoreType: storedAcademics.scoreType === "percentage" ? "percentage" : storedAcademics.scoreType === "cgpa" ? "cgpa" : "",
          semester: typeof storedAcademics.currentSemester === "number" ? storedAcademics.currentSemester : null,
        },
        new Date(),
      )
    : null;
  const extraData = {
    ...previousExtra,
    ...stored.extraPatch,
    ...(cgpaClaim ? { cgpaVerification: cgpaClaim } : {}),
    ...(accountType ? { accountType } : {}),
    // First acceptance is the one that counts; it is never cleared by a later save.
    ...(body.ndaAccepted && !previousExtra.ndaAcceptedAt ? { ndaAcceptedAt: new Date().toISOString() } : {}),
    // Marks the profile as submitted, so later saves keep it complete (INT-04).
    ...(body.final && !previousExtra.profileSubmittedAt ? { profileSubmittedAt: new Date().toISOString() } : {}),
    // Emergency contact: the legacy keys, plus name/relation (admin already reads emergencyName).
    ...(body.emergencyPhone !== undefined ? { emergencyPhone: body.emergencyPhone.replace(/\D/g, "") || null } : {}),
    ...(body.emergencyPhone !== undefined || body.emergencyCountryCode !== undefined ? { emergencyCountryCode: "+91" } : {}),
    ...(body.emergencyName !== undefined ? { emergencyName: body.emergencyName.trim() || null } : {}),
    ...(body.emergencyRelation !== undefined ? { emergencyRelation: body.emergencyRelation.trim() || null } : {}),
    ...(body.secondPocName !== undefined ? { secondPocName: body.secondPocName.trim() || null } : {}),
    ...(body.secondPocRelation !== undefined ? { secondPocRelation: body.secondPocRelation.trim() || null } : {}),
    ...(body.secondPocPhone !== undefined ? { secondPocPhone: body.secondPocPhone.replace(/\D/g, "") || null } : {}),
    ...(body.secondPocCountryCode !== undefined ? { secondPocCountryCode: body.secondPocCountryCode } : {}),
    ...(body.openToWork !== undefined ? openToWorkPatch(body.openToWork, previousExtra) : {}),
    ...(body.photoUrl ? { photoUrl: body.photoUrl } : {}),
  };

  // Cities are for onsite or hybrid work only; a remote-only profile keeps
  // none (bug sheet 23 Oct), whatever an older client sends.
  const modes = body.locationTypes ? workModes(body.locationTypes) : existing?.locationTypes ?? [];
  const inPerson = modes.length === 0 || modes.includes("onsite") || modes.includes("hybrid");

  const values = {
    userId: session.uid,
    linkedinUrl: body.linkedinUrl ?? existing?.linkedinUrl ?? null,
    city: body.city ?? existing?.city ?? null,
    state: body.state ?? existing?.state ?? null,
    pinCode: body.pinCode ?? existing?.pinCode ?? null,
    // Blank means "not given yet": stored as NULL, never "". Both columns are
    // UNIQUE, so a second "" would fail every later intern's save (INT-32).
    aadhaarNumber: body.aadhaarNumber || existing?.aadhaarNumber || null,
    panNumber: body.panNumber || existing?.panNumber || null,
    experienceJson: stored.experienceJson ?? existing?.experienceJson ?? [],
    previewSummary: body.previewSummary ?? existing?.previewSummary ?? null,
    skills: stored.skills ?? existing?.skills ?? [],
    locationTypes: modes,
    preferredLocations: inPerson ? (body.preferredLocations ?? existing?.preferredLocations ?? []) : [],
    hasLaptop: body.hasLaptop ?? existing?.hasLaptop ?? null,
    extraData,
    updatedAt: new Date(),
  };

  try {
    // Parallel first saves each read "no row yet" above; under the per-intern lock the latest row is read again, so one
    // row is written, and a save built on an older read (another save or upload landed meanwhile) is refused, not merged blind.
    const outcome = await withInternLock(session.uid, async (tx) => {
      const [fresh] = await tx
        .select()
        .from(schema.internOnboarding)
        .where(eq(schema.internOnboarding.userId, session.uid))
        .orderBy(desc(schema.internOnboarding.createdAt))
        .limit(1);
      if (fresh?.id !== existing?.id || fresh?.updatedAt?.getTime() !== existing?.updatedAt?.getTime()) return "changed" as const;
      if (fresh) await tx.update(schema.internOnboarding).set(values).where(eq(schema.internOnboarding.id, fresh.id));
      else await tx.insert(schema.internOnboarding).values(values);
      return "saved" as const;
    });
    if (outcome === "changed") {
      return NextResponse.json({ error: "Your profile was saved from another window just now. Reload the page and try again.", code: "save_conflict" }, { status: 409 });
    }
  } catch (err) {
    // Two accounts saving the same Aadhaar/PAN at once get past the check above.
    if ((err as { code?: string; cause?: { code?: string } }).code === "23505" || (err as { cause?: { code?: string } }).cause?.code === "23505") {
      return NextResponse.json({ error: "This Aadhaar or PAN number is already linked to another account.", step: 0 }, { status: 409 });
    }
    throw err;
  }
  return NextResponse.json({
    ok: true,
    onboarded: onboarded || Boolean(body.final),
    // What is stored now (a staff-hidden profile ignores "on"), so the switch and banner show the server's value.
    openToWork: (extraData as Record<string, unknown>).openToWork !== false,
  });
}

/** Upload keys the store mints for this intern: `<uid prefix>.<random>.<ext>` (security/sign.ts). */
function ownUploadKey(uid: string): RegExp {
  const prefix = uid.replace(/[^a-z0-9_-]/gi, "").slice(0, 32) || "x";
  return new RegExp(`^${prefix}\\.[A-Za-z0-9_-]{20,32}\\.(jpg|png|webp|pdf)$`);
}
