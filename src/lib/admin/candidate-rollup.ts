import { proposalOutcome } from "../proposals.ts";
import { proposalTypeOf, type PipelineType } from "./proposal-pipeline.ts";

export type CandidateRollup = {
  internId: string;
  name: string;
  email: string | null;
  phone: string | null;
  received: number;
  won: number;
  lost: number;
  open: number;
  companies: string[];
  last: Date | null;
};

type Source = {
  status: string;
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
 * The By candidate rows: one per intern, counting only offers of `type` ("" = every offer), so a candidate with no
 * offer of that type is left out and Received / Accepted / Declined / Open all describe the same offers.
 */
export function candidateRollup(proposals: Source[], type: PipelineType | ""): CandidateRollup[] {
  const byIntern = new Map<string, CandidateRollup>();
  for (const p of proposals) {
    if (type && proposalTypeOf(p.offerDetails, p.currency) !== type) continue;
    const name = `${p.internFirstName ?? ""} ${p.internLastName ?? ""}`.trim() || p.internEmail || "Candidate";
    const row = byIntern.get(p.internId) ?? { internId: p.internId, name, email: p.internEmail, phone: p.internPhone, received: 0, won: 0, lost: 0, open: 0, companies: [], last: null };
    row.received += 1;
    row[proposalOutcome(p.status)] += 1;
    const company = p.companyName ?? "Company";
    if (!row.companies.includes(company)) row.companies.push(company);
    if (p.createdAt && (!row.last || p.createdAt > row.last)) row.last = p.createdAt;
    byIntern.set(p.internId, row);
  }
  return [...byIntern.values()];
}
