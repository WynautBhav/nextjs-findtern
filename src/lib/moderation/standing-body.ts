import { z } from "zod";

import { EVIDENCE_MAX } from "./strikes.ts";

/** Pure (relative imports only) so the guard runs under plain `node --test`. The standing routes use it via standing-route.ts. */
export const WARNINGS_OFF = "Warnings are switched off. Freeze the account instead.";

// "violation" stays in the enum so it is refused by name below, not as a generic invalid request.
const bodySchema = z.object({
  action: z.enum(["violation", "freeze", "unfreeze"]),
  reason: z.string().min(1).max(64),
  evidenceNote: z.string().max(EVIDENCE_MAX + 200),
  expectedViolations: z.number().int().min(0).max(1000).optional(),
}).strict();

export type StandingBody = z.infer<typeof bodySchema> & { action: "freeze" | "unfreeze" };

export function parseStandingBody(raw: unknown): { ok: true; data: StandingBody } | { ok: false; error: string } {
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid request" };
  if (parsed.data.action === "violation") return { ok: false, error: WARNINGS_OFF };
  return { ok: true, data: parsed.data as StandingBody };
}
