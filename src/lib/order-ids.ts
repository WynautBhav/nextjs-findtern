type Raw = Record<string, unknown> | null | undefined;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** An id list as stored: an array, a JSON array string, a comma list, or one id. */
function idList(v: unknown): string[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.map((x) => String(x ?? "").trim()).filter(Boolean);
  const s = String(v).trim();
  if (!s) return [];
  if (s.startsWith("[")) {
    try {
      return idList(JSON.parse(s));
    } catch {
      return [];
    }
  }
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

/**
 * Proposal IDs an employer order covers: the ONE reader (billing-plan, company-ledger and stipend-dues use it too), in
 * every shape the legacy app and this app have written. Since migration 0061 the same ids are also rows in
 * employer_payment_proposals. Pure, so tests and client code can use it.
 */
export function orderProposalIds(raw: Raw): string[] {
  const r = obj(raw);
  const notes = obj(r.notes ?? obj(r.order).notes);
  return idList(notes.proposalIds ?? notes.proposal_ids ?? r.proposalIds ?? r.proposal_ids ?? notes.proposalId ?? notes.proposal_id);
}
