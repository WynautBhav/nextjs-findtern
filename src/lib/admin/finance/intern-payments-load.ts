import { inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";
import { GUARANTEE_REFUND_REASON } from "@/lib/guarantee-refund";
import { parseOffer } from "@/lib/offer";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";
import { loadPayouts } from "@/lib/admin/payout-list";
import { proposalOf } from "@/lib/admin/stipend-dues";
import { candidateInrMinor } from "./candidate-money";
import { feeRowOf } from "./candidates";
import type { PaidItem, Person, UpcomingItem } from "./intern-payments";

/**
 * What the Payments to candidates tab reads (owner sketch, 2 Dec 2026): paid payouts of every kind, refunds that went
 * back to the candidate, the next pending stipend or bonus, and each candidate's promo code. The same sources as the
 * Payouts and Refunds lists (`loadPayouts`, `payment_refunds`), so no figure can differ from theirs. All ₹.
 * shortcut: reads every payout and refund (the other finance lists do the same); page it in SQL past tens of thousands of rows.
 */
export async function loadPaymentsData(): Promise<{ paid: PaidItem[]; upcoming: UpcomingItem[]; people: Person[] }> {
  const db = getDb();
  const [{ rows: payouts }, refunds, fees] = await Promise.all([
    loadPayouts({}, { offset: 0, limit: null, sort: "created", dir: "desc" }),
    // A refund is money back to the candidate once it is `refunded`; `settled_at` is the day it settled (the payment's own day is not it).
    db.$client.query(
      `SELECT r.id, p.intern_id, r.amount_minor, p.currency, r.reason, r.gateway_refund_id,
              coalesce(r.settled_at, r.initiated_at, r.updated_at, r.created_at) AS paid_at,
              trim(coalesce(u.first_name,'')||' '||coalesce(u.last_name,'')) AS name, u.email
         FROM payment_refunds r JOIN intern_payments p ON p.id = r.intern_payment_id LEFT JOIN users u ON u.id = p.intern_id
        WHERE r.status = 'refunded'`,
    ),
    loadInternInvoices(),
  ]);

  const paid: PaidItem[] = [];
  const pending: (typeof payouts)[number][] = [];
  for (const p of payouts) {
    const status = p.status.toLowerCase();
    if (status === "pending") pending.push(p); // a payroll payout reopened to pending shows as upcoming, never vanishes
    if (status === "paid" && (p.kind === "stipend" || p.kind === "completion_bonus" || p.kind === "payroll")) {
      paid.push({ id: p.id, internId: p.internId, kind: p.kind, amountMinor: p.amountMinor, paidAt: p.paidAt ? new Date(p.paidAt).toISOString() : null, referenceId: p.referenceId });
    }
  }
  for (const r of refunds.rows) {
    paid.push({
      id: r.id as string,
      internId: r.intern_id as string,
      kind: r.reason === GUARANTEE_REFUND_REASON ? "guarantee_refund" : "refund",
      amountMinor: candidateInrMinor(r.amount_minor as number, r.currency as string | null),
      paidAt: r.paid_at ? new Date(r.paid_at as string).toISOString() : null,
      referenceId: (r.gateway_refund_id as string | null) ?? null,
    });
  }

  // The offer each pending payout is against: a stipend carries it in raw, a bonus on its own column.
  const bonusIds = pending.filter((p) => p.kind === "completion_bonus").map((p) => p.id);
  const bonusOf = new Map<string, string | null>();
  if (bonusIds.length) {
    const rows = await db.select({ id: schema.internPayouts.id, proposalId: schema.internPayouts.bonusProposalId }).from(schema.internPayouts).where(inArray(schema.internPayouts.id, bonusIds));
    for (const r of rows) bonusOf.set(r.id, r.proposalId);
  }
  const proposalIdOf = (p: (typeof pending)[number]) => (p.kind === "completion_bonus" ? (bonusOf.get(p.id) ?? null) : (proposalOf(p.raw) ?? null));
  const ids = [...new Set(pending.map(proposalIdOf).filter((x): x is string => Boolean(x)))];
  const offerOf = new Map<string, "internship" | "fulltime">();
  if (ids.length) {
    const rows = await db.select({ id: schema.proposals.id, offerDetails: schema.proposals.offerDetails, currency: schema.proposals.currency }).from(schema.proposals).where(inArray(schema.proposals.id, ids));
    for (const r of rows) offerOf.set(r.id, parseOffer(r.offerDetails, r.currency).fullTime !== null ? "fulltime" : "internship");
  }
  const upcoming: UpcomingItem[] = pending.map((p) => {
    const proposalId = proposalIdOf(p);
    return { id: p.id, internId: p.internId, kind: p.kind === "completion_bonus" ? "completion_bonus" : "stipend", amountMinor: p.amountMinor, scheduledFor: p.scheduledFor, proposalId, offer: proposalId ? (offerOf.get(proposalId) ?? null) : null };
  });

  const promoOf = new Map<string, string>();
  for (const f of fees.map(feeRowOf)) if (f.status === "completed" && f.promo.codeLabel && !promoOf.has(f.internId)) promoOf.set(f.internId, f.promo.codeLabel);
  const people = new Map<string, Person>();
  const person = (internId: string, name: string | null | undefined, email: string | null | undefined) => {
    const have = people.get(internId);
    if (!have || (!have.name && name)) people.set(internId, { internId, name: (name ?? "").trim(), email: email ?? null, promo: promoOf.get(internId) ?? null });
  };
  for (const p of payouts) person(p.internId, p.internName, p.internEmail);
  for (const r of refunds.rows) person(r.intern_id as string, r.name as string, r.email as string | null);
  return { paid, upcoming, people: [...people.values()] };
}
