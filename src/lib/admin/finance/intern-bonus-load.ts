import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { hiredWhere } from "@/lib/admin/scope";
import { AI_EMPLOYER_ID } from "@/lib/ai-employer";
import { loadCompletionBonuses } from "@/lib/admin/completion-bonus-list";
import { canPayOut } from "@/lib/admin/payout-kind";
import { bonusAmountMinor, bonusBand } from "@/lib/completion-bonus";
import { rawScore } from "@/lib/employer-candidates";
import { isHiredProposal } from "@/lib/hire-status";
import { parseOffer } from "@/lib/offer";
import { getCompletionBonusBands } from "@/lib/platform-settings";
import { bonusBoardRow, type BonusBoardRow } from "./intern-bonus";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

/**
 * The Completion bonus tab: every internship that earned a bonus (loadCompletionBonuses, the Payouts list's own source,
 * so the amount, status and reference cannot differ) plus every internship hire still running (Pending), whose amount is
 * today's band at the live rates. Not listed: full-time offers and placements that ended early (no bonus is owed).
 */
export async function loadBonusBoard(): Promise<BonusBoardRow[]> {
  const pool = getDb().$client;
  const [earned, hires, bands] = await Promise.all([
    loadCompletionBonuses(),
    getDb().execute(sql`
      SELECT p.id, p.intern_id, p.status, p.offer_details, p.currency, p.hired_at, p.ended_at, p.completion_bonus_at, p.employer_id,
             e.company_name, pr.project_name, u.first_name, u.last_name, u.email
        FROM proposals p
        LEFT JOIN employers e ON e.id = p.employer_id
        LEFT JOIN projects pr ON pr.id = p.project_id
        LEFT JOIN users u ON u.id = p.intern_id
       WHERE ${hiredWhere("p")} AND p.employer_id <> ${AI_EMPLOYER_ID}`),
    getCompletionBonusBands(),
  ]);
  const hireOf = new Map(hires.rows.map((h) => [h.id as string, h]));
  const internIds = [...new Set([...earned.map((r) => r.internId), ...hires.rows.map((h) => h.intern_id as string)])];
  const onb = internIds.length
    ? await pool.query(`SELECT DISTINCT ON (user_id) user_id, extra_data FROM intern_onboarding WHERE user_id = ANY($1::text[]) ORDER BY user_id, created_at DESC NULLS LAST, id DESC`, [internIds])
    : { rows: [] };
  const extraOf = new Map(onb.rows.map((o) => [o.user_id as string, obj(o.extra_data)]));
  const bank = (internId: string) => {
    const ok = canPayOut(extraOf.get(internId) ?? null);
    return ok.ok ? null : ok.error;
  };
  const offerTitle = (h: Obj | undefined, project: string | null) => (h ? parseOffer(h.offer_details, h.currency as string | null).roleTitle : null) || project || "Internship offer";

  const rows: BonusBoardRow[] = [];
  for (const r of earned) {
    const h = hireOf.get(r.proposalId);
    // A completion with no payout row (before payouts were created on completion): no bonus for a full-time or ended hire,
    // else today's band at the live rates, as for a running hire.
    if (!r.payoutId && h && (parseOffer(h.offer_details, h.currency as string | null).fullTime || h.ended_at)) continue;
    const score = rawScore(extraOf.get(r.internId) ?? {});
    rows.push(bonusBoardRow({
      proposalId: r.proposalId, internId: r.internId, name: r.internName, email: r.internEmail,
      employerId: r.employerId, company: r.companyName, offer: offerTitle(h, r.projectName),
      band: r.bandId ?? bonusBand(score), completed: true, completedAt: iso(r.completedAt), amountMinor: r.amountMinor ?? (r.payoutId ? null : bonusAmountMinor(score, bands)),
      payoutId: r.payoutId, payoutStatus: r.payoutStatus, paidAt: iso(r.paidAt), reference: r.referenceId, bankProblem: bank(r.internId),
    }));
  }
  const listed = new Set(earned.map((r) => r.proposalId));
  for (const h of hires.rows) {
    const id = h.id as string;
    if (listed.has(id) || !isHiredProposal({ status: h.status as string, hiredAt: iso(h.hired_at) })) continue;
    const offer = parseOffer(h.offer_details, h.currency as string | null);
    if (offer.fullTime || h.ended_at) continue;
    const internId = h.intern_id as string;
    const score = rawScore(extraOf.get(internId) ?? {});
    const completed = Boolean(h.completion_bonus_at) || String(h.status).toLowerCase() === "completed";
    rows.push(bonusBoardRow({
      proposalId: id, internId, name: `${h.first_name ?? ""} ${h.last_name ?? ""}`.trim() || "Candidate", email: (h.email as string | null) ?? null,
      employerId: (h.employer_id as string | null) ?? null, company: (h.company_name as string | null) ?? null, offer: offerTitle(h, (h.project_name as string | null) ?? null),
      band: bonusBand(score), completed, completedAt: iso(h.completion_bonus_at), amountMinor: bonusAmountMinor(score, bands),
      payoutId: null, payoutStatus: null, paidAt: null, reference: null, bankProblem: bank(internId),
    }));
  }
  return rows;
}
