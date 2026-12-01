import { orderRecordedFee } from "../billing-plan.ts";
import { isSubscriptionOrderRaw } from "../employer-subscription.ts";
import { parseOffer } from "../offer.ts";
import { orderProposalIds } from "../order-ids.ts";
import { RECEIVED_STATUSES } from "./invoice-rows.ts";

/**
 * What an employer payment is, in the words Orders, Employer invoices and Transactions share. Pure (no DB, no React):
 * one function per fact, so the three screens and the CSV cannot disagree.
 *
 *  - kind:    Internship / Full-time / Mixed (a cart with both) / Pro subscription / Other (no hire on it).
 *  - channel: owner rule (1 Dec 2026): Drive when every hire on the order came through a college drive, Normal when
 *             none did, Mixed when both. Pro and orders with no hire have none (null).
 *  - hiring fee: the one-time per-candidate fee the order recorded (`notes.perHireFeeMinor`), never a list price.
 *  - paid state: Paid when the money reached us (the ledgers' received statuses), else Pending.
 */

export type PaymentKind = "Internship" | "Full-time" | "Mixed" | "Pro subscription" | "Other";
export type PaymentChannel = "Drive" | "Normal" | "Mixed";
export type PaidState = "Paid" | "Pending";

/** The order facts these rules read. */
export type KindOrder = { raw: unknown; status: string; currency?: string | null };
/** A hire an order covers: its proposal's drive and offer (the offer says whether it is a full-time hire). */
export type LinkedProposal = { proposalId: string; driveId: string | null; offerDetails: unknown; currency?: string | null };

const hasDrive = (p: LinkedProposal) => typeof p.driveId === "string" && p.driveId.trim() !== "";
const isFullTime = (p: LinkedProposal) => parseOffer(p.offerDetails as never, p.currency as never).fullTime !== null;

export function paymentKind(order: KindOrder, linked: readonly LinkedProposal[]): PaymentKind {
  if (isSubscriptionOrderRaw(order.raw)) return "Pro subscription";
  if (linked.length === 0) return "Other";
  const fullTime = linked.filter(isFullTime).length;
  return fullTime === 0 ? "Internship" : fullTime === linked.length ? "Full-time" : "Mixed";
}

export function paymentChannel(order: KindOrder, linked: readonly LinkedProposal[]): PaymentChannel | null {
  if (isSubscriptionOrderRaw(order.raw) || linked.length === 0) return null;
  const drive = linked.filter(hasDrive).length;
  return drive === 0 ? "Normal" : drive === linked.length ? "Drive" : "Mixed";
}

/** Sum of the per-hire fees the order recorded for its own hires, in the order's currency; null when it recorded none (older orders, due-month orders, Pro). */
export function hiringFee(order: Pick<KindOrder, "raw">): number | null {
  if (isSubscriptionOrderRaw(order.raw)) return null;
  const fees = orderProposalIds(order.raw as Record<string, unknown> | null).map((id) => orderRecordedFee(order.raw, id)).filter((f): f is number => f !== null);
  return fees.length ? fees.reduce((a, b) => a + b, 0) : null;
}

export function paidState(order: Pick<KindOrder, "status">): PaidState {
  return RECEIVED_STATUSES.has(String(order.status ?? "").trim().toLowerCase()) ? "Paid" : "Pending";
}

export type PaymentMeta = { kind: PaymentKind; channel: PaymentChannel | null; hiringFeeMinor: number | null; paidState: PaidState };

/**
 * The four facts for many orders in one pass (no query per order). A hire is linked to an order by the
 * `employer_payment_proposals` rows (`links`) or by the ids in the order's own notes, whichever names it; a proposal
 * that no longer exists is skipped.
 */
export function paymentMetaByOrder(
  orders: readonly (KindOrder & { id: string })[],
  links: readonly { paymentId: string; proposalId: string }[],
  proposals: readonly LinkedProposal[],
): Map<string, PaymentMeta> {
  const byId = new Map(proposals.map((p) => [p.proposalId, p]));
  const linkedIds = new Map<string, Set<string>>();
  for (const l of links) linkedIds.set(l.paymentId, (linkedIds.get(l.paymentId) ?? new Set<string>()).add(l.proposalId));
  const out = new Map<string, PaymentMeta>();
  for (const o of orders) {
    const ids = new Set([...(linkedIds.get(o.id) ?? []), ...orderProposalIds(o.raw as Record<string, unknown> | null)]);
    const linked = [...ids].map((id) => byId.get(id)).filter((p): p is LinkedProposal => p !== undefined);
    out.set(o.id, { kind: paymentKind(o, linked), channel: paymentChannel(o, linked), hiringFeeMinor: hiringFee(o), paidState: paidState(o) });
  }
  return out;
}
