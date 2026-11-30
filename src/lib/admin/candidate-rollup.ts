import { proposalOutcome } from "../proposals.ts";
import { PIPELINE_BUCKETS, proposalTypeOf, type PipelineBucket } from "./proposal-pipeline.ts";

export type CandidateRollup = {
  internId: string;
  name: string;
  email: string | null;
  phone: string | null;
  received: number;
  internship: number;
  fullTime: number;
  won: number;
  lost: number;
  open: number;
  companies: string[];
  last: Date | null;
  /** Offers per pipeline outcome (the Proposals tab's cards), so the status chips and their columns use its one rule. */
  buckets: Record<PipelineBucket, number>;
};

type Source = {
  status: string;
  bucket: PipelineBucket;
  currency: string | null;
  offerDetails: unknown;
  createdAt: Date | null;
  internId: string;
  internFirstName: string | null;
  internLastName: string | null;
  internEmail: string | null;
  internPhone: string | null;
  companyName: string | null;
};

/**
 * The By candidate rows: one per intern over every offer, with Received split into Internship and Full-time
 * (proposalTypeOf, the pipeline's one type rule) so internship + fullTime === received.
 */
export function candidateRollup(proposals: Source[]): CandidateRollup[] {
  const byIntern = new Map<string, CandidateRollup>();
  for (const p of proposals) {
    const name = `${p.internFirstName ?? ""} ${p.internLastName ?? ""}`.trim() || p.internEmail || "Candidate";
    const row = byIntern.get(p.internId) ?? { internId: p.internId, name, email: p.internEmail, phone: p.internPhone, received: 0, internship: 0, fullTime: 0, won: 0, lost: 0, open: 0, companies: [], last: null, buckets: Object.fromEntries(PIPELINE_BUCKETS.map((b) => [b, 0])) as Record<PipelineBucket, number> };
    row.received += 1;
    if (proposalTypeOf(p.offerDetails, p.currency) === "fulltime") row.fullTime += 1;
    else row.internship += 1;
    row[proposalOutcome(p.status)] += 1;
    row.buckets[p.bucket] += 1;
    const company = p.companyName ?? "Company";
    if (!row.companies.includes(company)) row.companies.push(company);
    if (p.createdAt && (!row.last || p.createdAt > row.last)) row.last = p.createdAt;
    byIntern.set(p.internId, row);
  }
  return [...byIntern.values()];
}

/** The By candidate status chips: candidates with at least one offer in each outcome, counted over the rows given. */
export function candidateBucketCounts(rows: readonly CandidateRollup[]): Record<PipelineBucket, number> {
  return Object.fromEntries(PIPELINE_BUCKETS.map((b) => [b, rows.filter((r) => r.buckets[b] > 0).length])) as Record<PipelineBucket, number>;
}
