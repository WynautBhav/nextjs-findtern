import { getDb } from "@/lib/db";
import { AI_EMPLOYER_ID, AI_INTERVIEW_EMAIL } from "@/lib/ai-employer";
import { legacyFeeFlag } from "@/lib/admin/fee-flag";
import type { GuaranteeRefundRow } from "@/lib/admin/guarantee-refunds";
import { isMoneyReceived } from "@/lib/admin/revenue";
import { guaranteeMisses, guaranteeReason, guaranteeState } from "@/lib/guarantee";
import { guaranteeRefund } from "@/lib/guarantee-refund";
import { candidateInrMinor, candidateInrTotal } from "@/lib/admin/finance/candidate-money";
import { isHiredProposal } from "@/lib/hire-status";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

/**
 * Every student who paid the activation fee, as one GuaranteeRefundRow: the facts below go through guaranteeRefund, the same
 * function the refund route calls, so the list and the button agree. Students whose AI score is not live yet have no window
 * and are counted in `notStarted`, not listed. `internId` loads one student (the route's recheck).
 */
export async function loadGuaranteeRefunds(opts: { internId?: string; now?: Date } = {}): Promise<{ rows: GuaranteeRefundRow[]; notStarted: number }> {
  const now = opts.now ?? new Date();
  const pool = getDb().$client;
  const only = opts.internId ?? null;
  const [payments, onboarding, memberships, proposals, interviews, refunds] = await Promise.all([
    pool.query(
      `SELECT id, intern_id, gateway, amount_minor, currency, payment_id FROM intern_payments WHERE status = 'paid' AND ($1::text IS NULL OR intern_id = $1) ORDER BY paid_at DESC NULLS LAST`,
      [only],
    ),
    pool.query(
      `SELECT DISTINCT ON (user_id) user_id, extra_data, ai_score_live_at, updated_at, created_at FROM intern_onboarding
        WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, created_at DESC NULLS LAST, id DESC`,
      [only],
    ),
    pool.query(`SELECT user_id, status, verified_by, left_at FROM college_memberships WHERE ($1::text IS NULL OR user_id = $1)`, [only]),
    pool.query(
      `SELECT intern_id, status, offer_details, currency, hired_at FROM proposals WHERE status <> 'draft' AND employer_id <> $2 AND ($1::text IS NULL OR intern_id = $1)`,
      [only, AI_EMPLOYER_ID],
    ),
    // The AI interview date, only to date a live score that predates the stored column (migration 0062's backfill rule).
    pool.query(
      `SELECT DISTINCT ON (i.intern_id) i.intern_id,
              (CASE i.selected_slot WHEN 1 THEN i.slot1 WHEN 2 THEN i.slot2 WHEN 3 THEN i.slot3 END) AT TIME ZONE 'UTC' AS slot_at,
              i.created_at AT TIME ZONE 'UTC' AS created_at
         FROM interviews i LEFT JOIN employers e ON e.id = i.employer_id
        WHERE (i.employer_id = $2 OR lower(e.company_email) = $3) AND ($1::text IS NULL OR i.intern_id = $1)
        ORDER BY i.intern_id, i.created_at DESC NULLS LAST`,
      [only, AI_EMPLOYER_ID, AI_INTERVIEW_EMAIL],
    ),
    pool.query(`SELECT intern_payment_id, status, amount_minor FROM payment_refunds`),
  ]);

  const received = payments.rows.filter((p) => isMoneyReceived({ gateway: p.gateway }) && Number(p.amount_minor) > 0);
  const payOf = Map.groupBy(received, (p) => p.intern_id as string);
  const onbOf = new Map(onboarding.rows.map((o) => [o.user_id as string, o]));
  const flagged = onboarding.rows.filter((o) => !payOf.has(o.user_id) && legacyFeeFlag(o.extra_data));
  const ids = [...new Set([...payOf.keys(), ...flagged.map((o) => o.user_id as string)])];
  if (ids.length === 0) return { rows: [], notStarted: 0 };

  const users = await pool.query(`SELECT id, first_name, last_name, email, country_code, phone_number FROM users WHERE id = ANY($1::text[])`, [ids]);
  const userOf = new Map(users.rows.map((u) => [u.id as string, u]));
  const memOf = new Map(memberships.rows.filter((m) => !m.left_at).map((m) => [m.user_id as string, { status: m.status as string, verifiedBy: (m.verified_by as string | null) ?? null, leftAt: null }]));
  const propsOf = Map.groupBy(proposals.rows, (p) => p.intern_id as string);
  const interviewOf = new Map(interviews.rows.map((i) => [i.intern_id as string, i]));
  const refundsOf = Map.groupBy(refunds.rows, (r) => r.intern_payment_id as string);

  const rows: GuaranteeRefundRow[] = [];
  let notStarted = 0;
  for (const id of ids) {
    const onb = onbOf.get(id);
    const extra = obj(onb?.extra_data);
    const mine = payOf.get(id) ?? [];
    const flagAmount = Number(obj(extra.payment).finalAmountMinor ?? obj(extra.payment).amountMinor ?? 0) || 0;
    // Candidate money is ₹ only: a USD payment (and a refund of it) is read as rupees at ₹100 = $1.
    const paid = { amountMinor: mine.length ? candidateInrTotal(mine.map((p) => ({ amountMinor: Number(p.amount_minor), currency: p.currency as string | null }))) : Math.max(0, flagAmount) };

    if (paid.amountMinor <= 0) continue; // a code or a college covered it, or it was marked paid with no amount: nothing to refund

    // The stored live date; a student scored before the column existed is dated by their AI interview, as the migration did.
    const live = typeof extra.findternScore === "number" && extra.findternScore > 0;
    const itv = interviewOf.get(id);
    const scoreLiveAt = onb?.ai_score_live_at ?? (live ? (itv?.slot_at ?? itv?.created_at ?? onb?.updated_at ?? onb?.created_at ?? null) : null);

    const myProposals = (propsOf.get(id) ?? []).map((p) => ({ status: p.status as string | null, offerDetails: p.offer_details, currency: p.currency as string | null }));
    const misses = guaranteeMisses(myProposals, now);
    const state = guaranteeState(extra, misses, memOf.get(id), now);
    const myRefunds = mine.flatMap((p) => (refundsOf.get(p.id as string) ?? []).map((x) => ({ ...x, currency: p.currency as string | null })));
    const result = guaranteeRefund(
      {
        scoreLiveAt: scoreLiveAt as Date | string | null,
        paid,
        refundedMinor: candidateInrTotal(myRefunds.filter((r) => r.status === "refunded").map((r) => ({ amountMinor: Number(r.amount_minor), currency: r.currency }))),
        refundStarted: myRefunds.some((r) => ["eligible", "review", "pending", "initiated"].includes(r.status as string)),
        guarantee: state,
        guaranteeWhy: guaranteeReason(state, misses, extra, now),
        hired: (propsOf.get(id) ?? []).some((p) => isHiredProposal({ status: p.status as string, hiredAt: iso(p.hired_at) })),
      },
      now,
    );
    if (result.status === "not_started") {
      notStarted += 1;
      continue;
    }
    const user = userOf.get(id);
    const gateway = mine.find((p) => p.gateway === "razorpay" && p.payment_id);
    rows.push({
      internId: id,
      name: `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() || "Unnamed student",
      email: (user?.email as string | undefined) ?? "-",
      phone: user?.phone_number ? `${(user.country_code as string | null) ?? ""} ${user.phone_number as string}`.trim() : null,
      paid,
      target: gateway ? { paymentRowId: gateway.id as string, gateway: "razorpay", paymentId: gateway.payment_id as string, paymentAmountMinor: candidateInrMinor(Number(gateway.amount_minor), gateway.currency as string | null), currency: gateway.currency as string | null } : null,
      result,
    });
  }
  rows.sort((a, b) => (a.result.eligibleOn ?? "9").localeCompare(b.result.eligibleOn ?? "9") || a.name.localeCompare(b.name));
  return { rows, notStarted };
}
