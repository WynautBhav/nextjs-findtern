import { getDb } from "@/lib/db";
import { AI_EMPLOYER_ID, AI_INTERVIEW_EMAIL } from "@/lib/ai-employer";
import { legacyFeeFlag } from "@/lib/admin/fee-flag";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";
import { isMoneyReceived } from "@/lib/admin/revenue";
import { guaranteeMisses, guaranteeReason, guaranteeState, hiddenDays, hiddenTooLong } from "@/lib/guarantee";
import { isHiredProposal } from "@/lib/hire-status";
import { parseOffer } from "@/lib/offer";
import { candidateInrMinor, candidateInrTotal } from "./candidate-money";
import { feeRowOf } from "./candidates";
import { refundRow, type RefundRow } from "./intern-refunds";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

/**
 * Every candidate whose guarantee has started (AI score live), paid or not, as one RefundRow. The facts are read the way
 * loadGuaranteeRefunds reads them (same tables, same guarantee functions), so a status cannot differ between screens.
 * `internId` loads one candidate (the Log payment route's recheck). `withPromo` reads promo codes from the fee invoices
 * (the Payments tab's source); the route skips it.
 * shortcut: reads every candidate in memory, as the other finance lists do; move filters into SQL past tens of thousands.
 */
export async function loadInternRefunds(opts: { internId?: string; now?: Date; withPromo?: boolean } = {}): Promise<RefundRow[]> {
  const now = opts.now ?? new Date();
  const pool = getDb().$client;
  const only = opts.internId ?? null;
  const onboarding = await pool.query(
    `SELECT DISTINCT ON (user_id) user_id, extra_data, ai_score_live_at, updated_at, created_at FROM intern_onboarding
      WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, created_at DESC NULLS LAST, id DESC`,
    [only],
  );
  const scored = onboarding.rows.filter((o) => o.ai_score_live_at || (typeof obj(o.extra_data).findternScore === "number" && (obj(o.extra_data).findternScore as number) > 0));
  const ids = scored.map((o) => o.user_id as string);
  if (ids.length === 0) return [];

  const [users, payments, memberships, proposals, interviews, refunds, fees] = await Promise.all([
    pool.query(`SELECT id, first_name, last_name, email, country_code, phone_number FROM users WHERE id = ANY($1::text[])`, [ids]),
    pool.query(`SELECT id, intern_id, gateway, amount_minor, currency, payment_id FROM intern_payments WHERE status = 'paid' AND intern_id = ANY($1::text[]) ORDER BY paid_at DESC NULLS LAST`, [ids]),
    pool.query(`SELECT user_id, status, verified_by, left_at FROM college_memberships WHERE user_id = ANY($1::text[])`, [ids]),
    pool.query(`SELECT intern_id, status, offer_details, currency, hired_at FROM proposals WHERE status <> 'draft' AND employer_id <> $2 AND intern_id = ANY($1::text[])`, [ids, AI_EMPLOYER_ID]),
    // Dates a live score from before the ai_score_live_at column (migration 0062's backfill rule), as loadGuaranteeRefunds does.
    pool.query(
      `SELECT DISTINCT ON (i.intern_id) i.intern_id,
              (CASE i.selected_slot WHEN 1 THEN i.slot1 WHEN 2 THEN i.slot2 WHEN 3 THEN i.slot3 END) AT TIME ZONE 'UTC' AS slot_at,
              i.created_at AT TIME ZONE 'UTC' AS created_at
         FROM interviews i LEFT JOIN employers e ON e.id = i.employer_id
        WHERE (i.employer_id = $2 OR lower(e.company_email) = $3) AND i.intern_id = ANY($1::text[])
        ORDER BY i.intern_id, i.created_at DESC NULLS LAST`,
      [ids, AI_EMPLOYER_ID, AI_INTERVIEW_EMAIL],
    ),
    pool.query(
      `SELECT r.intern_payment_id, r.status, r.amount_minor, r.gateway_refund_id, coalesce(r.settled_at, r.updated_at, r.created_at) AS at
         FROM payment_refunds r JOIN intern_payments p ON p.id = r.intern_payment_id WHERE p.intern_id = ANY($1::text[]) ORDER BY r.created_at`,
      [ids],
    ),
    opts.withPromo ? loadInternInvoices() : Promise.resolve([]),
  ]);

  const userOf = new Map(users.rows.map((u) => [u.id as string, u]));
  const payOf = Map.groupBy(payments.rows.filter((p) => isMoneyReceived({ gateway: p.gateway }) && Number(p.amount_minor) > 0), (p) => p.intern_id as string);
  const memOf = new Map(memberships.rows.filter((m) => !m.left_at).map((m) => [m.user_id as string, { status: m.status as string, verifiedBy: (m.verified_by as string | null) ?? null, leftAt: null }]));
  const propsOf = Map.groupBy(proposals.rows, (p) => p.intern_id as string);
  const interviewOf = new Map(interviews.rows.map((i) => [i.intern_id as string, i]));
  const refundsOf = Map.groupBy(refunds.rows, (r) => r.intern_payment_id as string);
  const promoOf = new Map<string, string>();
  for (const f of fees.map(feeRowOf)) if (f.status === "completed" && f.promo.codeLabel && !promoOf.has(f.internId)) promoOf.set(f.internId, f.promo.codeLabel);

  return scored.map((onb) => {
    const id = onb.user_id as string;
    const extra = obj(onb.extra_data);
    const mine = payOf.get(id) ?? [];
    const flagAmount = legacyFeeFlag(onb.extra_data) ? Number(obj(extra.payment).finalAmountMinor ?? obj(extra.payment).amountMinor ?? 0) || 0 : 0;
    const paidMinor = mine.length ? candidateInrTotal(mine.map((p) => ({ amountMinor: Number(p.amount_minor), currency: p.currency as string | null }))) : Math.max(0, flagAmount);
    const itv = interviewOf.get(id);
    const startsAt = iso(onb.ai_score_live_at ?? itv?.slot_at ?? itv?.created_at ?? onb.updated_at ?? onb.created_at);
    const props = propsOf.get(id) ?? [];
    const misses = guaranteeMisses(props.map((p) => ({ status: p.status as string | null, offerDetails: p.offer_details, currency: p.currency as string | null })), now);
    const state = guaranteeState(extra, misses, memOf.get(id), now);
    const myRefunds = mine.flatMap((p) => (refundsOf.get(p.id as string) ?? []).map((r) => ({ ...r, currency: p.currency as string | null })));
    const settled = myRefunds.filter((r) => r.status === "refunded");
    // The biggest fee payment is the one a refund goes against (one live refund per payment, payment_refunds index).
    const target = [...mine].sort((a, b) => Number(b.amount_minor) - Number(a.amount_minor))[0];
    const user = userOf.get(id);
    return refundRow({
      internId: id,
      name: `${user?.first_name ?? ""} ${user?.last_name ?? ""}`.trim() || "Unnamed candidate",
      email: (user?.email as string | undefined) ?? null,
      phone: user?.phone_number ? `${(user.country_code as string | null) ?? ""} ${user.phone_number as string}`.trim() : null,
      promo: promoOf.get(id) ?? null,
      college: state === "none",
      paidMinor,
      payment: target ? { rowId: target.id as string, amountMinor: candidateInrMinor(Number(target.amount_minor), target.currency as string | null), currency: target.currency as string | null } : null,
      startsAt,
      misses: misses.total,
      received: props.filter((p) => !parseOffer(p.offer_details, p.currency as string | null).fullTime).length,
      hiddenDays: hiddenDays(extra, now),
      hiddenOver: hiddenTooLong(extra, now),
      ended: state === "ended",
      endedWhy: guaranteeReason(state, misses, extra, now),
      hired: props.some((p) => isHiredProposal({ status: p.status as string, hiredAt: iso(p.hired_at) })),
      refunded: settled.length
        ? { amountMinor: candidateInrTotal(settled.map((r) => ({ amountMinor: Number(r.amount_minor), currency: r.currency }))), reference: (settled.at(-1)?.gateway_refund_id as string | null) ?? null, at: iso(settled.at(-1)?.at) }
        : null,
      inFlight: myRefunds.some((r) => ["eligible", "review", "pending", "initiated"].includes(r.status as string)),
    });
  });
}
