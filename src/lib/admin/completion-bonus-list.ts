import { desc, eq, isNotNull, or, sql } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import type { BonusBand } from "@/lib/completion-bonus";
import type { BonusRow } from "@/lib/admin/completion-bonus-rows";
import { candidateInrMinor } from "@/lib/admin/finance/candidate-money";

const BANDS = ["standard", "skilled", "assured"];

/**
 * Every internship that earned a completion bonus: its proposal has `completion_bonus_at` (set once by completeInternship,
 * the same rule the intern's +1 score uses) or it already has a bonus payout (a hire has at most one: unique index).
 * The amount, status and bank reference are the `intern_payouts` row itself, so this list, the Intern payouts ledger,
 * the tiles and the intern's own Earnings page can never disagree.
 */
export async function loadCompletionBonuses(): Promise<BonusRow[]> {
  const p = schema.proposals;
  const ip = schema.internPayouts;
  const rows = await getDb()
    .select({
      proposalId: p.id,
      internId: p.internId,
      firstName: schema.users.firstName,
      lastName: schema.users.lastName,
      email: schema.users.email,
      countryCode: schema.users.countryCode,
      phoneNumber: schema.users.phoneNumber,
      employerId: schema.employers.id,
      companyName: schema.employers.companyName,
      projectName: schema.projects.projectName,
      completedAt: p.completionBonusAt,
      payoutId: ip.id,
      payoutStatus: ip.status,
      amountMinor: ip.amountMinor,
      currency: ip.currency,
      raw: ip.raw,
      referenceId: ip.referenceId,
      paidAt: ip.paidAt,
    })
    .from(p)
    .leftJoin(ip, sql`${ip.bonusProposalId} = ${p.id} and ${ip.kind} = 'completion_bonus'`)
    .leftJoin(schema.users, eq(schema.users.id, p.internId))
    .leftJoin(schema.employers, eq(schema.employers.id, p.employerId))
    .leftJoin(schema.projects, eq(schema.projects.id, p.projectId))
    .where(or(isNotNull(p.completionBonusAt), isNotNull(ip.id)))
    .orderBy(sql`${p.completionBonusAt} desc nulls last`, desc(ip.createdAt));

  return rows.map((r) => {
    const band = ((r.raw ?? {}) as { bandId?: unknown }).bandId;
    return {
      proposalId: r.proposalId,
      internId: r.internId,
      internName: `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim() || "Candidate",
      internEmail: r.email,
      internPhone: r.phoneNumber ? `${r.countryCode ?? ""} ${r.phoneNumber}`.trim() : null,
      employerId: r.employerId,
      companyName: r.companyName,
      projectName: r.projectName,
      completedAt: r.completedAt,
      bandId: typeof band === "string" && BANDS.includes(band) ? (band as BonusBand) : null,
      amountMinor: r.payoutId ? candidateInrMinor(r.amountMinor, r.currency) : null, // ₹ only
      payoutId: r.payoutId,
      payoutStatus: r.payoutStatus,
      referenceId: r.referenceId,
      paidAt: r.paidAt,
    };
  });
}
