import { and, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm";

import { AI_EMPLOYER_ID, AI_INTERVIEW_EMAIL } from "@/lib/ai-employer";
import { dbPoolBusy, getDb, schema } from "@/lib/db";
import { SCHEDULER_BUSY_RETRIES, SCHEDULER_BUSY_RETRY_MS, inProcessSchedulersAllowed, schedulerStartDelayMs } from "@/lib/db/pool-config";
import { readSkills, scoreOf } from "@/lib/employer-candidates";
import { activeHireWhere, activeProject } from "@/lib/admin/scope";
import { notify } from "@/lib/notify";
import { sendPaymentReminders } from "@/lib/payment-reminders-job";
import { sendProRenewalReminders } from "@/lib/subscription/renewal-job";
import { hasFeedbackText } from "@/lib/interview-feedback";

/**
 * In-process jobs, ported from the legacy interviewReminderScheduler and
 * notificationScheduler. Started from instrumentation.ts when SCHEDULERS=on,
 * which suits the long-running KVM process. Dedupe keys match the legacy ones
 * exactly, so the two apps never double-notify while they share a database.
 */

/**
 * Once per process, not once per module copy: the flag lives on globalThis so a second evaluation of this module
 * (another bundle, a dev-server reload) cannot start a second set of timers.
 */
const STARTED = Symbol.for("findtern.schedulers.started");
const g = globalThis as unknown as Record<symbol, boolean | undefined>;

export function startSchedulers(env: Record<string, string | undefined> = process.env) {
  if (!inProcessSchedulersAllowed(env)) return; // Vercel: /api/cron/tick covers every job below
  if (g[STARTED]) return;
  g[STARTED] = true;
  // A cold serverless instance boots because a request arrived. Starting the jobs now would fire their first
  // queries in parallel with that request and with every other cold start, so the first run is 45-90 s away.
  setTimeout(begin, schedulerStartDelayMs()).unref?.();
}

function begin() {
  // A job that finds the pool busy waits and retries a few times rather than queueing behind user requests.
  const run = (name: string, fn: () => Promise<void>, retries = SCHEDULER_BUSY_RETRIES) => {
    const attempt = (left: number) => {
      if (dbPoolBusy() && left > 0) {
        setTimeout(() => attempt(left - 1), SCHEDULER_BUSY_RETRY_MS).unref?.();
        return;
      }
      fn().catch((e) => console.error(`[scheduler] ${name} failed`, e));
    };
    return () => attempt(retries);
  };

  const reminders = run("interview reminders", interviewReminders);
  const daily = run("notification jobs", notificationJobs);
  const expiry = run("offer expiry", async () => void (await import("@/lib/proposal-expiry-db").then((m) => m.sweepProposalExpiry())));
  const outbox = run("email outbox", async () => void (await import("@/lib/outbox/run").then((m) => m.runOutboxTick())), 0); // every 30 s: skip a busy tick, the next one is close
  // Every 10 min: fetch queued Fireflies transcripts and purge expired text; once an hour (first run in the hour) also poll for a missed webhook.
  const transcripts = run("meeting transcripts", async () => void (await import("@/lib/meetings/transcripts-db").then((m) => m.sweepTranscripts({ poll: new Date().getMinutes() < 10 }))), 0);
  reminders();
  daily();
  expiry();
  setInterval(reminders, 5 * 60 * 1000);
  setInterval(daily, 6 * 60 * 60 * 1000);
  // Hourly: an accepted offer is not payable once its start day begins (00:00 IST); this makes that state permanent. The daily Vercel cron is the backstop.
  setInterval(expiry, 60 * 60 * 1000);
  setInterval(outbox, 30_000);
  setInterval(transcripts, 10 * 60 * 1000);
  console.log("[scheduler] started");
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);
/** Legacy `isoWeekKeyUtc`: the week's Monday as YYYY-MM-DD, then `_wk`. Kept
    byte-identical so the two apps share one dedupe key per week. */
function weekKey(d: Date) {
  const base = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const monday = new Date(base.getTime() - ((base.getUTCDay() + 6) % 7) * 86_400_000);
  return `${dayKey(monday)}_wk`;
}

/* ── Interview reminders: 24h, 12h and 1h before, both parties ───────── */

const REMINDER_HOURS = [24, 12, 1] as const;
const AI_EMPLOYER_EMAIL = AI_INTERVIEW_EMAIL;

export async function interviewReminders() {
  const db = getDb();
  const now = Date.now();
  const rows = await db
    .select({ i: schema.interviews, email: schema.employers.companyEmail })
    .from(schema.interviews)
    .leftJoin(schema.employers, eq(schema.employers.id, schema.interviews.employerId))
    .leftJoin(schema.projects, eq(schema.projects.id, schema.interviews.projectId))
    .where(
      and(
        // An interview on a project Findtern took down is on hold: nobody is reminded of it (no project = unaffected).
        isNull(schema.projects.takenDownAt),
        eq(schema.interviews.status, "scheduled"),
        or(
          gte(schema.interviews.slot1, new Date(now)),
          gte(schema.interviews.slot2, new Date(now)),
          gte(schema.interviews.slot3, new Date(now)),
        ),
      ),
    );
  for (const { i, email } of rows) {
    // AI interviews are run by Findtern, not an employer (legacy
    // interviewReminderScheduler.ts skips employerId "admin").
    if (i.employerId === AI_EMPLOYER_ID || email === AI_EMPLOYER_EMAIL) continue;
    // No slot picked yet: the first slot that exists (legacy
    // interviewReminderScheduler.ts:5), not blindly slot 1.
    const slots = [i.slot1, i.slot2, i.slot3];
    const start = i.selectedSlot ? slots[i.selectedSlot - 1] : slots.find(Boolean);
    if (!start) continue;
    const hoursLeft = (start.getTime() - now) / 3_600_000;
    // The tightest window we're inside; earlier ones were sent on earlier ticks.
    const hours = [...REMINDER_HOURS].reverse().find((h) => hoursLeft > 0 && hoursLeft <= h);
    if (!hours) continue;
    // The bucket only dedupes. The copy states the real time left, so an
    // interview booked 5 hours out does not get "in 12 hours".
    const left = timeLeft(hoursLeft);
    for (const who of ["intern", "employer"] as const) {
      const recipientId = who === "intern" ? i.internId : i.employerId;
      const dedupeKey = await reminderKey(`interview_reminder:${i.id}:${who}:${hours}h`, who, recipientId, start, hours);
      await notify({
        to: { type: who, id: recipientId },
        type: "interview_reminder",
        title: `Interview in ${left}`,
        message: `Reminder: your interview starts in ${left}.`,
        // Findtern's own /meet/<token> page, never the raw Meet URL.
        data: { interviewId: i.id, hours, slotAt: start.toISOString(), ...(i.gateToken ? { link: `/meet/${i.gateToken}` } : {}) },
        dedupeKey,
      });
    }
  }
}

/**
 * The dedupe key for one reminder (SYS-06).
 *
 * The legacy key (`interview_reminder:<id>:<who>:<h>h`) has no slot time, so
 * once an interview was rescheduled its reminders never went out again. The
 * legacy key is still used, byte for byte, whenever it is free or was used
 * for this slot, so the two apps keep sharing one key per reminder. Only
 * when that key was already spent before this slot's window opened (i.e. on
 * an earlier slot) does the reminder get a key with the slot time in it.
 */
async function reminderKey(
  legacyKey: string,
  recipientType: "intern" | "employer",
  recipientId: string,
  start: Date,
  hours: number,
): Promise<string> {
  const [prior] = await getDb()
    .select({ at: schema.notifications.createdAt })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.recipientType, recipientType),
        eq(schema.notifications.recipientId, recipientId),
        eq(schema.notifications.dedupeKey, legacyKey),
      ),
    )
    .limit(1);
  if (!prior?.at) return legacyKey;
  // Sent before this slot's window opened (with a few minutes of slack for
  // the 5-minute tick): that reminder was for the old time.
  const windowOpens = start.getTime() - hours * 3_600_000 - 10 * 60_000;
  return prior.at.getTime() < windowOpens ? `${legacyKey}:${start.toISOString()}` : legacyKey;
}

function timeLeft(hours: number): string {
  if (hours < 1) {
    const mins = Math.max(1, Math.round(hours * 60));
    return mins === 1 ? "1 minute" : `${mins} minutes`;
  }
  const h = Math.round(hours);
  return h === 1 ? "1 hour" : `${h} hours`;
}

/* ── Six-hourly notification jobs ────────────────────────────────────── */

export async function notificationJobs(now: Date = new Date()) {
  for (const [name, job] of [
    ["monthly profile views", monthlyProfileViews],
    ["cart inactivity", cartInactivity],
    ["weekly hire tip", weeklyHireTip],
    ["intern profile nudge", internProfileNudges],
    ["employer profile nudge", employerProfileNudges],
    ["talent spotlight", talentSpotlight],
    ["interview feedback request", feedbackRequests],
    ["payment reminders", (now: Date) => sendPaymentReminders(now)],
    ["pro renewal reminders", (now: Date) => sendProRenewalReminders(now)],
  ] as const) {
    await job(now).catch((e) => console.error(`[scheduler] ${name} failed`, e));
  }
}

async function monthlyProfileViews(now: Date) {
  if (now.getUTCDate() !== 1) return;
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await getDb()
    .select({ internId: schema.profileViews.internId, views: sql<number>`count(*)::int` })
    .from(schema.profileViews)
    .where(and(gte(schema.profileViews.createdAt, from), lt(schema.profileViews.createdAt, to)))
    .groupBy(schema.profileViews.internId);
  for (const r of rows) {
    await notify({
      to: { type: "intern", id: r.internId },
      type: "monthly_profile_views",
      title: "Monthly profile views",
      message: `Growth check: ${r.views} employer views last month. Keep your profile fresh.`,
      data: { views: r.views },
      dedupeKey: `monthly_profile_views:${r.internId}:${monthKey(from)}`,
    });
  }
}

async function cartInactivity(now: Date) {
  const rows = await getDb()
    .select({ employerId: schema.employerCartItems.employerId, n: sql<number>`count(*)::int` })
    .from(schema.employerCartItems)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.employerCartItems.projectId))
    .where(
      and(
        // A shortlist on a taken-down project cannot be acted on, so it is not nagged about.
        isNull(schema.projects.takenDownAt),
        eq(schema.employerCartItems.listType, "cart"),
        lte(schema.employerCartItems.createdAt, new Date(now.getTime() - 3 * 86_400_000)),
      ),
    )
    .groupBy(schema.employerCartItems.employerId);
  for (const r of rows) {
    await notify({
      to: { type: "employer", id: r.employerId },
      type: "cart_inactivity",
      title: "Cart reminder",
      message: `You still have ${r.n} candidate${r.n === 1 ? "" : "s"} waiting in your cart.`,
      data: { count: r.n },
      dedupeKey: `cart_inactivity:${r.employerId}:${dayKey(now)}`,
    });
  }
}

/**
 * Mondays, to onboarded employers with a hire. Alternates by ISO week: even
 * weeks carry the legacy full-time pitch (notificationScheduler.ts:17), odd
 * weeks the timesheet tip. One dedupe key per employer per week either way.
 */
async function weeklyHireTip(now: Date) {
  if (now.getUTCDay() !== 1) return;
  const rows = await getDb()
    .select({
      employerId: schema.proposals.employerId,
      internId: schema.proposals.internId,
      first: schema.users.firstName,
      last: schema.users.lastName,
    })
    .from(schema.proposals)
    .innerJoin(schema.employers, eq(schema.employers.id, schema.proposals.employerId))
    .leftJoin(schema.users, eq(schema.users.id, schema.proposals.internId))
    .leftJoin(schema.projects, eq(schema.projects.id, schema.proposals.projectId))
    .where(
      and(
        // The tip tells the employer to approve timesheets or hire full-time: both are blocked on a taken-down project.
        isNull(schema.projects.takenDownAt),
        activeHireWhere("proposals"),
        eq(schema.employers.isActive, true),
        eq(schema.employers.onboardingCompleted, true),
      ),
    );
  const firstHire = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!firstHire.has(r.employerId)) firstHire.set(r.employerId, r);
  const pitchWeek = isoWeekNumber(now) % 2 === 0;
  for (const [employerId, r] of firstHire) {
    const internName = `${r.first ?? ""} ${r.last ?? ""}`.trim() || "your intern";
    await notify({
      to: { type: "employer", id: employerId },
      type: "weekly_hire_tip",
      title: "Weekly tip",
      message: pitchWeek
        ? `Internship going well? Consider hiring ${internName} full-time.`
        : "Approve timesheets on time and share clear weekly goals; interns who get both deliver more.",
      data: pitchWeek ? { internId: r.internId, internName } : undefined,
      dedupeKey: `weekly_hire_tip:${employerId}:${weekKey(now)}`,
    });
  }
}

/** ISO-8601 week number (1-53) of a UTC date. */
function isoWeekNumber(d: Date): number {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** SQL: no notification with this dedupe key exists yet for the recipient, so the 6-hourly jobs skip rows already nudged. */
const notNotifiedYet = (recipientType: string, recipientId: unknown, keyPrefix: string, suffix: string) =>
  sql`not exists (select 1 from ${schema.notifications} n where n.recipient_type = ${recipientType} and n.recipient_id = ${recipientId} and n.dedupe_key = concat(${keyPrefix}::text, ${recipientId}, ${suffix}::text))`;

async function internProfileNudges(now: Date) {
  const rows = await getDb()
    .select({ id: schema.users.id, first: schema.users.firstName, o: schema.internOnboarding })
    .from(schema.users)
    .leftJoin(schema.internOnboarding, eq(schema.internOnboarding.userId, schema.users.id))
    .where(and(eq(schema.users.isActive, true), notNotifiedYet("intern", schema.users.id, "profile_completion_nudge:", `:${dayKey(now)}`)));
  for (const r of rows) {
    const o = r.o;
    if (o && readSkills(o.skills).length > 0 && o.city?.trim()) continue;
    await notify({
      to: { type: "intern", id: r.id },
      type: "profile_completion_nudge",
      title: "Complete your profile",
      message: `${r.first || "Hi"}, complete your profile to get noticed by employers.`,
      dedupeKey: `profile_completion_nudge:${r.id}:${dayKey(now)}`,
    });
  }
}

async function employerProfileNudges(now: Date) {
  const rows = await getDb().select().from(schema.employers).where(
    and(eq(schema.employers.isActive, true), notNotifiedYet("employer", schema.employers.id, "employer_profile_completion_nudge:", `:${dayKey(now)}`)),
  );
  for (const e of rows) {
    if (e.setupCompleted && e.onboardingCompleted && e.logoUrl && e.websiteUrl && e.companySize && e.city) continue;
    await notify({
      to: { type: "employer", id: e.id },
      type: "employer_profile_completion_nudge",
      title: "Complete your employer profile",
      message: "Missing details? Update your company profile today.",
      dedupeKey: `employer_profile_completion_nudge:${e.id}:${dayKey(now)}`,
    });
  }
}

/**
 * Daily talent spotlight (SYS-07), the legacy job (notificationScheduler.ts
 * 100-195): for each onboarded employer, the top 5 candidates by skill
 * overlap with their projects, then by Findtern Score. Two deliberate
 * differences: only live (published or legacy active) projects of active employers count, and the
 * notification carries candidate ids only. Legacy also put the interns'
 * full names in it, which showed identities before hire. Hidden profiles
 * are never spotlighted.
 */
async function talentSpotlight(now: Date) {
  const db = getDb();
  const projects = await db
    .select({ employerId: schema.projects.employerId, skills: schema.projects.skills })
    .from(schema.projects)
    // Deactivated or not-yet-onboarded employers get nothing.
    .innerJoin(schema.employers, eq(schema.employers.id, schema.projects.employerId))
    .where(
      and(
        // Published (lifecycle) or the legacy active; a paused, draft or closed project is not being hired for.
        activeProject(),
        // A taken-down project is not hired for: no spotlight is built from its skills.
        isNull(schema.projects.takenDownAt),
        eq(schema.employers.isActive, true),
        eq(schema.employers.onboardingCompleted, true),
      ),
    );
  if (projects.length === 0) return;
  const pool = (await db.select().from(schema.internOnboarding))
    .filter((o) => ((o.extraData ?? {}) as Record<string, unknown>).openToWork !== false)
    .map((o) => ({
      internId: o.userId,
      score: scoreOf(o) ?? 0,
      skills: new Set(readSkills(o.skills).map((s) => s.trim().toLowerCase())),
    }));
  const wanted = new Map<string, Set<string>>();
  for (const p of projects) {
    const set = wanted.get(p.employerId) ?? new Set<string>();
    for (const s of (p.skills as string[] | null) ?? []) {
      const k = String(s ?? "").trim().toLowerCase();
      if (k) set.add(k);
    }
    wanted.set(p.employerId, set);
  }
  for (const [employerId, skills] of wanted) {
    if (skills.size === 0) continue;
    const top = pool
      .map((c) => ({ ...c, overlap: [...skills].filter((s) => c.skills.has(s)).length }))
      .filter((c) => c.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || b.score - a.score)
      .slice(0, 5);
    if (top.length === 0) continue;
    await notify({
      to: { type: "employer", id: employerId },
      type: "talent_spotlight",
      title: "Talent spotlight",
      message: `Today's top ${top.length === 1 ? "candidate" : `${top.length} candidates`} for your projects, matched on skills and Findtern Score.`,
      data: { skills: [...skills].slice(0, 25), candidateIds: top.map((c) => c.internId) },
      dedupeKey: `talent_spotlight:${employerId}:${dayKey(now)}`,
    });
  }
}

async function feedbackRequests(now: Date) {
  // Same rule and key as legacy: completed interviews, real employers only,
  // dated by the interview's last update.
  const rows = await getDb()
    .select({ id: schema.interviews.id, employerId: schema.interviews.employerId, at: schema.interviews.updatedAt, created: schema.interviews.createdAt, notes: schema.interviews.notes, email: schema.employers.companyEmail })
    .from(schema.interviews)
    .innerJoin(schema.employers, eq(schema.employers.id, schema.interviews.employerId))
    .leftJoin(schema.projects, eq(schema.projects.id, schema.interviews.projectId))
    .where(
      and(
        // Feedback is an employer action; it is blocked while the project is taken down, so it is not requested.
        isNull(schema.projects.takenDownAt),
        eq(schema.interviews.status, "completed"),
        // The key's trailing day part is derived from updated_at, so match on the prefix.
        sql`not exists (select 1 from ${schema.notifications} n where n.recipient_type = 'employer' and n.recipient_id = ${schema.interviews.employerId} and n.dedupe_key like concat('interview_feedback_request:', ${schema.interviews.id}::text, ':', ${schema.interviews.employerId}::text, ':%'))`,
      ),
    );
  for (const i of rows) {
    if (i.employerId === AI_EMPLOYER_ID || i.email === AI_INTERVIEW_EMAIL) continue;
    if (hasFeedbackText(i.notes)) continue; // already given
    await notify({
      to: { type: "employer", id: i.employerId },
      type: "interview_feedback_request",
      title: "Provide interview feedback",
      message: "Share your thoughts on the interview so the candidate hears back.",
      data: { interviewId: i.id },
      dedupeKey: `interview_feedback_request:${i.id}:${i.employerId}:${dayKey(i.at ?? i.created ?? now)}`,
    });
  }
}
