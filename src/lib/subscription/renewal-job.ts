import { emails } from "@/lib/emails";
import { formatDate } from "@/lib/format";
import { mailFindternAdmin } from "@/lib/college/mail";
import { notify } from "@/lib/notify";
import { loadSubscriptionRows } from "@/lib/subscription/admin-list-load";
import { plannedReminders } from "@/lib/subscription/renewal";

/**
 * Findtern Pro renewal reminders, 30 and 7 days before the end date, to the employer and (once) to the Findtern team.
 * Runs in the six-hourly notification jobs (lib/schedulers, and /api/cron/tick on Vercel). The employer's notification
 * carries a per-employer, end-date and stage key, so reruns never double-send; the team is mailed only when that row is
 * new. A renewal moves the end date, so the next term gets its own reminders.
 * Email to the employer is off (owner, 1 Dec 2026): they get the in-app notification only. To switch the email on,
 * pass `email: emails.proRenewalReminder({ name: contact, endsOn, daysLeft: p.daysLeft })` to notify() below.
 */
export async function sendProRenewalReminders(now = new Date()): Promise<{ sent: number }> {
  const plan = plannedReminders((await loadSubscriptionRows(now)).rows, now);
  let sent = 0;
  for (const p of plan) {
    const endsOn = formatDate(p.endsAt);
    const fresh = await notify({
      to: { type: "employer", id: p.employerId },
      type: "pro_renewal_reminder",
      title: `Findtern Pro ends in ${p.daysLeft} ${p.daysLeft === 1 ? "day" : "days"}`,
      message: `Your Findtern Pro subscription ends on ${endsOn}. Renew to keep the CGPA and college filters.`,
      data: { endsAt: p.endsAt, daysLeft: p.daysLeft, stage: p.stage },
      dedupeKey: p.key,
    }).catch((e) => (console.error("[pro-renewals]", p.key, e), false));
    if (!fresh) continue;
    sent++;
    await mailFindternAdmin(emails.proRenewalAdmin({ company: p.company, endsOn, daysLeft: p.daysLeft }));
  }
  return { sent };
}
