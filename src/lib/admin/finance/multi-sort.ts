/**
 * Multi-column sorting for the Intern billing lists and their pop-ups (owner spec, 3 Dec 2026). Pure, no React.
 *
 * A click on a header makes that column the first sort key (a second click on the first key flips its direction);
 * the keys sorted on before stay as tie-breakers, up to MAX_SORTS. Shift+click adds or flips a key without moving it.
 */

export type SortDir = "asc" | "desc";
export type SortKey = { key: string; dir: SortDir };
export type SortValue = string | number | null | undefined;

export const MAX_SORTS = 3;

export function nextSorts(current: readonly SortKey[], key: string, opts: { additive?: boolean; firstDir?: SortDir } = {}): SortKey[] {
  const firstDir = opts.firstDir ?? "asc";
  const at = current.findIndex((s) => s.key === key);
  const flip = (d: SortDir): SortDir => (d === "asc" ? "desc" : "asc");
  if (opts.additive) {
    if (at >= 0) return current.map((s, i) => (i === at ? { key, dir: flip(s.dir) } : s));
    return [...current, { key, dir: firstDir }].slice(0, MAX_SORTS);
  }
  if (at === 0) return [{ key, dir: flip(current[0].dir) }, ...current.slice(1)];
  return [{ key, dir: firstDir }, ...current.filter((s) => s.key !== key)].slice(0, MAX_SORTS);
}

/** Missing values (null, undefined, "", NaN) always sort last, whichever way the column runs. */
const missing = (v: SortValue) => v === null || v === undefined || v === "" || (typeof v === "number" && Number.isNaN(v));

export function compareValues(a: SortValue, b: SortValue, dir: SortDir): number {
  if (missing(a) || missing(b)) return missing(a) === missing(b) ? 0 : missing(a) ? 1 : -1;
  const out = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en-IN", { numeric: true, sensitivity: "base" });
  return dir === "asc" ? out : -out;
}

/** A stable sort of `rows` by every key in turn. Unknown keys are skipped. */
export function sortRows<T>(rows: readonly T[], sorts: readonly SortKey[], valueOf: (row: T, key: string) => SortValue): T[] {
  if (!sorts.length) return [...rows];
  return rows
    .map((row, i) => ({ row, i }))
    .sort((x, y) => {
      for (const s of sorts) {
        const c = compareValues(valueOf(x.row, s.key), valueOf(y.row, s.key), s.dir);
        if (c) return c;
      }
      return x.i - y.i;
    })
    .map((x) => x.row);
}

/**
 * The sort keys of a server-rendered list in its URL: `sort` and `dir` (as every admin list already reads them) for the
 * first key, `then=key:dir,key:dir` for the tie-breakers. Unknown keys and repeats are dropped.
 */
export function parseUrlSorts(params: Record<string, string | undefined>, allowed?: readonly string[]): SortKey[] {
  const ok = (k: string) => k && (!allowed || allowed.includes(k));
  const out: SortKey[] = [];
  if (params.sort && ok(params.sort)) out.push({ key: params.sort, dir: params.dir === "asc" ? "asc" : "desc" });
  for (const part of (params.then ?? "").split(",")) {
    const [key, dir] = part.split(":");
    if (key && ok(key) && !out.some((s) => s.key === key)) out.push({ key, dir: dir === "asc" ? "asc" : "desc" });
  }
  return out.slice(0, MAX_SORTS);
}

export function urlSortParams(sorts: readonly SortKey[]): { sort: string; dir: string; then: string } {
  const [first, ...rest] = sorts;
  return { sort: first?.key ?? "", dir: first?.dir ?? "", then: rest.map((s) => `${s.key}:${s.dir}`).join(",") };
}
