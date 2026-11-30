import { and, eq, inArray } from "drizzle-orm";
import { isCodeVerifiedMembership } from "@/lib/intern-account";
import { after, NextResponse } from "next/server";

import { HIRED_STATUSES, isHiredProposal } from "@/lib/hire-status";
import { z } from "zod";

import { startDateFormat } from "@/components/employer/start-date-model";
import { learnField } from "@/lib/proposal-copy";
import { projectZone } from "@/lib/timezones";
import { withLock } from "@/lib/advisory-lock";
import { getDb, schema } from "@/lib/db";
import { driveSourceFor, logDriveActivity } from "@/lib/college/campus-lock";
import { calculateHireFees } from "@/lib/college/drive-pricing";
import { scoreOf, toCandidateProfile } from "@/lib/employer-candidates";
import { resolvePricing } from "@/lib/employer-pricing";
import { getPricingConfig } from "@/lib/platform-settings";
import { feeSettingOf } from "@/lib/pricing-config";
import { requireMutation } from "@/lib/guards-mutation";
import { assertProjectActionable } from "@/lib/projects/takedown-guard-server";
import { emails } from "@/lib/emails";
import { employerNames, notify } from "@/lib/notify";
import {
  buildOffer,
  normalizeLaptop,
  offerTermIssues,
  offerPastStart,
  parseOffer,
  PAID_LEAVE_OPTIONS,
  scheduledMonthlyHours,
  WEEKLY_SCHEDULES,
  workingDaysPerWeek,
  type WeeklySchedule,
} from "@/lib/offer";
import { employerRegion } from "@/lib/employer-pricing";
import { canEmployerSeeIntern, heldElsewhereIds } from "@/lib/employer-pool";
import { CANDIDATE_UNAVAILABLE } from "@/lib/candidate-hold";
import { isProjectOpen } from "@/lib/project-locations";
import { TAKEDOWN_BLOCKS, takedownBlock } from "@/lib/projects/takedown";
import { MEETING_ON_OFFER_LOCK, meetingHoldsOffer } from "@/lib/employer-interview-rules";
import { modeProblem, workPreferenceOf } from "@/lib/work-preference";
import { latestOnboardingOrder } from "@/lib/admin/latest-onboarding";

const LIVE = ["draft", "sent", "accepted", "interview_scheduled", "processing"];

const bodySchema = z
  .object({
  internId: z.string().min(1),
  projectId: z.string().min(1),
  flowType: z.enum(["direct", "interview_first"]).default("direct"),
  /** Ignored: the currency follows the company's country (India → INR). */
  currency: z.enum(["INR", "USD"]).optional(),
  /** The hiring-policy agreement shown before every proposal. */
  agreedToPolicy: z.literal(true, { message: "Agree to Findtern's hiring policies to send a proposal." }),
  roleTitle: z.string().trim().min(2, "Enter a role title of at least 2 characters.").max(120, "Keep the role title under 120 characters."),
  // Legacy required a job description, a city and state off-remote, the
  // hybrid split, a shift, a timezone and the laptop answer.
  jd: z.string().trim().min(1, "Add a job description.").max(4000, "Keep the job description under 4000 characters."),
  // What the intern will learn: mandatory (feedback sheet 2, row 3), checked here as well as in the composer.
  additionalInfo: learnField,
  mode: z.enum(["remote", "hybrid", "onsite"]),
  location: z.string().trim().max(120).default(""),
  city: z.string().trim().max(80).default(""),
  state: z.string().trim().max(80).default(""),
  officeDays: z.number().int().min(1).max(6).optional(),
  homeDays: z.number().int().min(1).max(6).optional(),
  startDate: startDateFormat,
  duration: z.enum(["1m", "2m", "3m", "6m"], "Pick a duration of 1, 2, 3 or 6 months."),
  /** Ignored: hours follow the schedule and paid leave (scheduledMonthlyHours). */
  monthlyHours: z.number().optional(),
  weeklySchedule: z.enum(Object.keys(WEEKLY_SCHEDULES) as [WeeklySchedule, ...WeeklySchedule[]]).default("mon_fri"),
  shiftFrom: z.string().min(1, "Pick the working hours.").max(10),
  shiftTo: z.string().min(1, "Pick the working hours.").max(10),
  timezone: z.string().min(1, "Pick a timezone.").max(64),
  laptop: z.string().min(1, "Say who provides the laptop.").max(20),
  paidLeavesPerMonth: z
    .number()
    .refine((n) => (PAID_LEAVE_OPTIONS as readonly number[]).includes(n), "Paid leave is 0 to 3 days a month, in half days.")
    .default(0),
  skills: z.array(z.string()).max(30).default([]),
})
  .superRefine((b, ctx) => {
    // Start date: a weekday, two days after today at least (business-days.ts); shift and timezone keep junk out of the stored offer.
    for (const i of offerTermIssues(b, new Date())) ctx.addIssue({ code: "custom", message: i.message, path: [i.path] });
    if (!["company", "candidate"].includes(normalizeLaptop(b.laptop))) {
      ctx.addIssue({ code: "custom", message: "Say who provides the laptop: the company or the candidate.", path: ["laptop"] });
    }
    if (b.mode !== "remote" && (!b.city || !b.state)) {
      ctx.addIssue({ code: "custom", message: "An on-site or hybrid role needs a city and state." });
    }
    if (b.mode === "hybrid") {
      if (!b.officeDays || !b.homeDays) {
        ctx.addIssue({ code: "custom", message: "A hybrid role needs office and work-from-home days." });
      } else if (b.officeDays + b.homeDays !== workingDaysPerWeek(b.weeklySchedule)) {
        // Legacy rule (EMH-27): the split covers the working week exactly.
        ctx.addIssue({
          code: "custom",
          message: `Office and home days must add up to ${workingDaysPerWeek(b.weeklySchedule)}, the working days in a week.`,
        });
      }
    }
  });

type Held = { held: string; proposalId?: string };

/**
 * What already holds this candidate for this company, from their live and
 * hired offers: the same three rules as the checks in POST. A lapsed offer
 * (start date passed unanswered) holds nothing (EMH-17).
 */
function candidateHeld(
  rows: { id: string; status: string; offerDetails: unknown; currency: string; hiredAt: Date | null }[],
): Held | null {
  const live = rows.find(
    (row) =>
      LIVE.includes(row.status) &&
      !((row.status === "sent" || row.status === "interview_scheduled") &&
        offerPastStart(parseOffer(row.offerDetails, row.currency).startDate)),
  );
  if (live) {
    return { held: "You already have a live offer with this candidate. Withdraw it or wait for their reply.", proposalId: live.id };
  }
  if (rows.some((row) => parseOffer(row.offerDetails, row.currency).fullTime)) {
    return { held: "A full-time offer has already been sent to this candidate." };
  }
  if (rows.some(isHiredProposal)) return { held: "Already hired. This candidate already works with you." };
  return null;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["employer"], ownerId: id });
  if (!guard.ok) return guard.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const b = parsed.data;
  const td = await assertProjectActionable(b.projectId, id);
  if (!td.ok) return td.response;

  const db = getDb();
  // Indian companies are billed in INR, everyone else in USD (row 64).
  const [employer] = await db
    .select({ country: schema.employers.country, countryCode: schema.employers.countryCode })
    .from(schema.employers)
    .where(eq(schema.employers.id, id))
    .limit(1);
  const currency = employerRegion(employer ?? {}) === "IN" ? "INR" : "USD";
  const [project] = await db
    .select({ id: schema.projects.id, status: schema.projects.status, takenDownAt: schema.projects.takenDownAt, timezone: schema.projects.timezone })
    .from(schema.projects)
    .where(and(eq(schema.projects.id, b.projectId), eq(schema.projects.employerId, id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: "Unknown project" }, { status: 404 });
  // Offers go out on open projects only (legacy picker; EMH-15).
  if (!isProjectOpen(project.status, project.takenDownAt)) {
    const blocked = takedownBlock(project, "send");
    if (blocked) return NextResponse.json({ error: blocked, code: "listing_taken_down" }, { status: 409 });
    return NextResponse.json({ error: "This project is not open for offers (it is closed, paused or a draft). Publish it again or pick an open project." }, { status: 409 });
  }

  // One offer at a time: held by another company's accepted offer or running hire. Neutral on purpose (no company, dates or pay).
  if ((await heldElsewhereIds(db, id, [b.internId])).has(b.internId)) {
    return NextResponse.json(CANDIDATE_UNAVAILABLE, { status: 409 });
  }
  // Only a pool candidate, or one this employer already works with.
  if (!(await canEmployerSeeIntern(db, id, b.internId))) {
    return NextResponse.json({ error: "Unknown candidate" }, { status: 404 });
  }

  // One live offer per candidate per employer, across projects (legacy rule).
  // An offer whose start date passed unanswered has lapsed: it no longer
  // holds the candidate (EMH-17).
  const liveRows = await db
    .select({
      id: schema.proposals.id,
      status: schema.proposals.status,
      offerDetails: schema.proposals.offerDetails,
      currency: schema.proposals.currency,
    })
    .from(schema.proposals)
    .where(
      and(
        eq(schema.proposals.employerId, id),
        eq(schema.proposals.internId, b.internId),
        inArray(schema.proposals.status, LIVE),
      ),
    );
  const live = liveRows.find(
    (row) =>
      !((row.status === "sent" || row.status === "interview_scheduled") &&
        offerPastStart(parseOffer(row.offerDetails, row.currency).startDate)),
  );
  if (live) {
    return NextResponse.json(
      { error: "You already have a live offer with this candidate. Withdraw it or wait for their reply.", proposalId: live.id },
      { status: 409 },
    );
  }

  const [[user], [onboarding]] = await Promise.all([
    db.select().from(schema.users).where(eq(schema.users.id, b.internId)).limit(1),
    db.select().from(schema.internOnboarding).where(eq(schema.internOnboarding.userId, b.internId)).orderBy(...latestOnboardingOrder(schema.internOnboarding)).limit(1),
  ]);
  if (!user || !onboarding || user.role !== "intern" || !user.isActive) {
    return NextResponse.json({ error: "Unknown candidate" }, { status: 404 });
  }
  // No "candidate's own laptop" for someone who said they have none (legacy
  // employer-send-proposal.tsx:719; EMH-18).
  if (normalizeLaptop(b.laptop) === "candidate" && onboarding.hasLaptop === false) {
    return NextResponse.json({ error: "This candidate doesn't have a laptop. The company needs to provide one." }, { status: 400 });
  }
  // Work location follows the candidate's own preference (bug sheet 23 Oct).
  const modeIssue = modeProblem(workPreferenceOf(onboarding, scoreOf(onboarding)), b.mode);
  if (modeIssue) return NextResponse.json({ error: modeIssue }, { status: 400 });
  // A full-time offer that is still open blocks an internship proposal
  // (legacy R:12767).
  const openOffers = await db
    .select({
      offerDetails: schema.proposals.offerDetails,
      currency: schema.proposals.currency,
      status: schema.proposals.status,
      hiredAt: schema.proposals.hiredAt,
    })
    .from(schema.proposals)
    .where(
      and(
        eq(schema.proposals.employerId, id),
        eq(schema.proposals.internId, b.internId),
        inArray(schema.proposals.status, [...LIVE, ...HIRED_STATUSES]),
      ),
    );
  if (openOffers.some((o) => parseOffer(o.offerDetails, o.currency).fullTime)) {
    return NextResponse.json({ error: "A full-time offer has already been sent to this candidate." }, { status: 409 });
  }
  // EMB-26: once hired by this company (any project) the candidate is locked
  // for further internships, as on legacy. A full-time offer has its own route.
  const hiredHere = openOffers.find(isHiredProposal);
  if (hiredHere) {
    return NextResponse.json({ error: "Already hired. This candidate already works with you." }, { status: 409 });
  }
  const { ratings } = toCandidateProfile(user, onboarding);
  const score = scoreOf(onboarding);
  if (!(score > 0)) {
    return NextResponse.json({ error: "This candidate hasn't completed the AI interview yet." }, { status: 400 });
  }
  // An interview booked for this project holds the offer until it happens.
  // One whose slots have all passed no longer blocks (legacy R:12880).
  const interviewRows = await db
    .select()
    .from(schema.interviews)
    .where(and(eq(schema.interviews.employerId, id), eq(schema.interviews.internId, b.internId)));
  // 26 Nov PDF: a booked meeting holds it until the employer marks it complete, even once its time is over.
  const hold = interviewRows.filter((iv) => !iv.projectId || iv.projectId === b.projectId).map((iv) => meetingHoldsOffer(iv)).find((h) => h.held);
  if (hold) {
    return NextResponse.json({ error: hold.booked ? MEETING_ON_OFFER_LOCK : "The offer opens once the interview has happened." }, { status: 409 });
  }
  if (score < 6 && (b.duration === "3m" || b.duration === "6m")) {
    return NextResponse.json({ error: "Candidates scoring below 6 can be offered up to 2 months." }, { status: 400 });
  }

  // Price comes from the candidate's band, never from the request.
  const plans = await db.select().from(schema.pricingPlans).where(eq(schema.pricingPlans.isActive, true));
  const pricing = await getPricingConfig();
  const rate = resolvePricing(score, plans, currency, null, feeSettingOf(pricing), pricing);
  // Campus drive pricing: decided here from where the candidate was sourced (a live drive this company is in, the student one
  // of its students), never from the request. Stays on the offer after the drive (lib/college/drive-pricing.ts).
  const source = await driveSourceFor(id, b.internId);
  const fees = calculateHireFees({ driveId: source?.driveId ?? null });
  const offerDetails = buildOffer({
    ...b,
    // The offer runs on the PROJECT's clock (feedback sheet 2, row 7): its zone wins over the one sent.
    timezone: projectZone(project.timezone, b.timezone),
    // Hours and money are worked out here, never taken from the request.
    monthlyHours: scheduledMonthlyHours(b.weeklySchedule, b.paidLeavesPerMonth),
    currency,
    hourlyRateMinor: rate.hourlyRateMinor,
    // 0 when the candidate's band is free right now; the fee is decided again at payment from the live setting (checkout.ts hireFeeMinor).
    perHireMinor: rate.perHireMinor,
    // The band's fee whether charged or not, kept on the offer so a later rate-card edit never reprices it.
    perHireListMinor: rate.perHireListMinor,
    // The stipend this band pays today, fixed on the offer when it is sent.
    pricing,
    candidateScore: score,
    projectSkills: b.skills,
    driveDiscountPercent: fees.discountPercent,
  });

  // The checks above ran before this request held the candidate. Repeated and
  // inserted under one lock, so two requests at once (a double click gave
  // three live offers) can't both pass.
  const created = await withLock(`offer:${id}:${b.internId}`, async (tx) => {
    // The early check can be stale: an admin takedown may have committed since. Re-read the project
    // under a shared row lock (the takedown holds FOR UPDATE), so either it is seen here or it waits
    // for this insert and then withdraws the new offer with the rest.
    const [live] = await tx
      .select({ takenDownAt: schema.projects.takenDownAt })
      .from(schema.projects)
      .where(eq(schema.projects.id, b.projectId))
      .for("share")
      .limit(1);
    if (takedownBlock(live, "send")) return { takenDown: true as const };
    const held = candidateHeld(
      await tx
        .select({
          id: schema.proposals.id,
          status: schema.proposals.status,
          offerDetails: schema.proposals.offerDetails,
          currency: schema.proposals.currency,
          hiredAt: schema.proposals.hiredAt,
        })
        .from(schema.proposals)
        .where(
          and(
            eq(schema.proposals.employerId, id),
            eq(schema.proposals.internId, b.internId),
            inArray(schema.proposals.status, [...LIVE, ...HIRED_STATUSES]),
          ),
        ),
    );
    if (held) return held;
    const [row] = await tx
      .insert(schema.proposals)
      .values({
        employerId: id,
        internId: b.internId,
        projectId: b.projectId,
        flowType: b.flowType,
        currency,
        offerDetails: { ...offerDetails, policyAcceptedAt: new Date().toISOString() },
        aiRatings: { communication: ratings.communication, coding: ratings.coding, aptitude: ratings.aptitude, overall: score },
        skills: b.skills,
        status: "sent",
        driveId: fees.driveId,
        pricingTier: fees.pricingTier,
        discountPercent: fees.discountPercent,
        ppoFeePercent: String(fees.ppoFeePercent),
      })
      .returning();
    return row;
  });
  if ("takenDown" in created) {
    return NextResponse.json({ error: TAKEDOWN_BLOCKS.send, code: "listing_taken_down" }, { status: 409 });
  }
  if ("held" in created) {
    return NextResponse.json({ error: created.held, ...(created.proposalId ? { proposalId: created.proposalId } : {}) }, { status: 409 });
  }
  const proposal = created;
  // The officer's activity log (never throws; one insert).
  if (source) await logDriveActivity(db, { driveId: source.driveId, collegeId: source.collegeId, employerId: id, action: "sent_internship_offer", metadata: { proposalId: proposal.id, internId: b.internId } });
  // The company stays hidden from the intern until it hires them. This used
  // to reveal it whenever any offer was merely open.
  const companyName = openOffers.some(isHiredProposal) ? (await employerNames(id)).company : "A company on Findtern";
  // The proposal is saved; tell the intern after responding, so the composer
  // is not held on the SMTP round-trip (bug sheet 22 Oct: "kept me on send
  // proposal page") and a mail failure cannot turn a sent offer into a 500.
  after(async () => {
    try {
      // A college-code student has no decline limit, so the email doesn't promise one (guarantee.ts guaranteeState).
      const [membership] = await db
        .select({ status: schema.collegeMemberships.status, verifiedBy: schema.collegeMemberships.verifiedBy, leftAt: schema.collegeMemberships.leftAt })
        .from(schema.collegeMemberships)
        .where(eq(schema.collegeMemberships.userId, b.internId))
        .limit(1);
      await notify({
        to: { type: "intern", id: b.internId },
        type: "proposal_received",
        title: "New proposal",
        message: `You have a new internship proposal for ${b.roleTitle}.`,
        data: { proposalId: proposal.id },
        email: emails.proposalReceived({ internName: user.firstName, companyName, role: b.roleTitle, proposalId: proposal.id, noGuarantee: isCodeVerifiedMembership(membership) }),
      });
    } catch (e) {
      console.error("[employer/proposals] notify", e);
    }
  });
  return NextResponse.json({ proposal: { id: proposal.id, status: proposal.status } }, { status: 201 });
}
