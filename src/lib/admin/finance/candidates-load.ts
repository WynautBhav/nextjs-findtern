import { getDb } from "@/lib/db";
import { rawScore } from "@/lib/employer-candidates";
import { getCompletionBonusBands } from "@/lib/platform-settings";
import { listRefunds } from "@/lib/refunds/refunds-db";
import { loadCompletionBonuses } from "@/lib/admin/completion-bonus-list";
import { loadGuaranteeRefunds } from "@/lib/admin/guarantee-refunds-load";
import { loadInternInvoices } from "@/lib/admin/intern-invoices-load";
import { withFeeRoutes } from "@/lib/admin/intern-fee-route-load";
import { loadPayouts } from "@/lib/admin/payout-list";
import {
  bonusesView, bonusRowOf, feeRowOf, feesView, guaranteeRowOf, guaranteeView, payoutRowOf, payoutsView, refundRowOf, refundsView, summarizeViews,
  type CandidateFilters, type CandidateSummary, type PageSlice,
} from "./candidates";

/**
 * Loaders of the Candidates section, one per `?view=` (contract VIEWS.candidates). Each reads its source the way the old
 * screen did (same functions, so the numbers cannot differ), then `candidates.ts` filters, searches and pages it:
 * `{ rows, total, summary }`, where `total` counts the filtered rows, `rows` is one page and `summary.pills` are the pill
 * badges. Rows are plain data (ISO strings, ₹ minor units) so they cross to client components.
 * shortcut: each view reads its whole source set and filters in memory (the old pages did the same); move the filters
 * into SQL if a view passes a few tens of thousands of rows.
 */

const feeRows = async () => (await withFeeRoutes(await loadInternInvoices())).map(feeRowOf);

const payoutRows = async () => {
  // Stipends only; bonuses have their own view. Every row (limit null), newest first; the engine pages them.
  const { rows } = await loadPayouts({ kind: "stipend" }, { offset: 0, limit: null, sort: "created", dir: "desc" });
  return rows.map(payoutRowOf);
};

const bonusRows = async () => {
  const [rows, bands] = await Promise.all([loadCompletionBonuses(), getCompletionBonusBands()]);
  const ids = [...new Set(rows.filter((r) => r.amountMinor === null).map((r) => r.internId))];
  const scores = new Map<string, number | null>();
  if (ids.length) {
    // Only rows with no payout yet need the score (to show what the bands will pay); the latest onboarding row holds it.
    const res = await getDb().$client.query(
      `SELECT DISTINCT ON (user_id) user_id, extra_data FROM intern_onboarding WHERE user_id = ANY($1::text[]) ORDER BY user_id, created_at DESC NULLS LAST, id DESC`,
      [ids],
    );
    for (const o of res.rows) scores.set(o.user_id as string, rawScore((o.extra_data ?? {}) as Record<string, unknown>));
  }
  return rows.map((r) => bonusRowOf(r, scores.get(r.internId) ?? null, bands));
};

const guaranteeRows = async () => (await loadGuaranteeRefunds()).rows.map(guaranteeRowOf);

const refundRows = async () => (await listRefunds({ limit: 100_000, offset: 0 })).rows.map(refundRowOf);

export const loadCandidateFees = async (f: CandidateFilters, page: PageSlice) => feesView(await feeRows(), f, page);
export const loadCandidatePayouts = async (f: CandidateFilters, page: PageSlice) => payoutsView(await payoutRows(), f, page);
export const loadCandidateBonuses = async (f: CandidateFilters, page: PageSlice) => bonusesView(await bonusRows(), f, page);
export const loadCandidateGuarantee = async (f: CandidateFilters, page: PageSlice) => guaranteeView(await guaranteeRows(), f, page);
export const loadCandidateRefunds = async (f: CandidateFilters, page: PageSlice) => refundsView(await refundRows(), f, page);

/** One count per view and every pill badge, unfiltered: the tab counts and the overview's links read this. */
export async function candidateSummary(): Promise<CandidateSummary> {
  const [fees, payouts, bonuses, guarantee, refunds] = await Promise.all([feeRows(), payoutRows(), bonusRows(), guaranteeRows(), refundRows()]);
  return summarizeViews({ fees, payouts, bonuses, guarantee, refunds });
}
