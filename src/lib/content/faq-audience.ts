/**
 * Which door a FAQ row belongs behind. The CMS stores a free-text `category`
 * ("Intern", "Employer", "College"; legacy rows carry a trailing space), and
 * every reader of the table splits on it the same way, so a College row can
 * never leak into the intern list. Anything unrecognised stays an intern
 * question so a mistyped category still shows up rather than vanishing.
 */
export type FaqAudience = "intern" | "employer" | "college";

export function faqAudience(category: string): FaqAudience {
  const c = category.trim().toLowerCase();
  if (c.startsWith("employer")) return "employer";
  if (c.startsWith("college")) return "college";
  return "intern";
}

export function splitFaqByAudience<T extends { category: string }>(items: readonly T[]): Record<FaqAudience, T[]> {
  const out: Record<FaqAudience, T[]> = { intern: [], employer: [], college: [] };
  for (const item of items) out[faqAudience(item.category)].push(item);
  return out;
}
