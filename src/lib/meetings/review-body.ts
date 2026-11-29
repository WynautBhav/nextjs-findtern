import { z } from "zod";

import { WARNINGS_OFF } from "../moderation/standing-body.ts";

/** Pure (relative imports only) so the guard runs under plain `node --test`. review-action.ts applies it. */
export const reviewBody = z.object({
  action: z.enum(["dismiss", "warn", "freeze"]),
  party: z.enum(["employer", "intern"]).optional(),
  reason: z.string().max(64).optional(),
  note: z.string().max(2200),
  expectedViolations: z.number().int().min(0).max(1000).optional(),
}).strict();
export type ReviewBody = z.infer<typeof reviewBody>;

/** Warnings are switched off: the error to answer with (400), or null for any other action. */
export const warnRefusal = (body: Pick<ReviewBody, "action">): string | null => (body.action === "warn" ? WARNINGS_OFF : null);

export function parseReviewBody(raw: unknown): { ok: true; data: ReviewBody } | { ok: false; error: string } {
  const parsed = reviewBody.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Invalid request" };
  const refused = warnRefusal(parsed.data);
  return refused ? { ok: false, error: refused } : { ok: true, data: parsed.data };
}
