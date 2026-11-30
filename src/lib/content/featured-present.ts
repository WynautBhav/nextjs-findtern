/**
 * How the home-page "Featured Skills" row is laid out, apart from the live counts (featured-counts.ts).
 *
 * The rows are admin-typed, so the page tidies them without touching the data: the same bench is shown once (two
 * "BDE" rows count the same candidates, so the second card was pure noise), a caption that is blank or still the
 * field label ("Caption") is not printed, and benches with candidates come before empty ones. Nothing is hidden:
 * an empty bench stays, just after the full ones. Relative imports only, so node's test runner can load it.
 */
type Row = { title: string; metaText: string | null; resourceCount: number };

const key = (title: string) => title.toLowerCase().trim().replace(/\s+/g, " ");

function cleanCaption(text: string | null): string | null {
  const t = (text ?? "").trim();
  if (!/[\p{L}\p{N}]/u.test(t) || t.toLowerCase() === "caption") return null;
  return t;
}

export function presentFeaturedSkills<T extends Row>(rows: T[]): T[] {
  const seen = new Set<string>();
  const shown: T[] = [];
  for (const r of rows) {
    const k = key(r.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    shown.push({ ...r, metaText: cleanCaption(r.metaText) });
  }
  return [...shown.filter((r) => r.resourceCount > 0), ...shown.filter((r) => r.resourceCount <= 0)];
}
