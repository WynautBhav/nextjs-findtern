// The builder's CGPA and score boxes are free text. A cut-off that is not a plain number used to be dropped without a
// word ("7,5" left the drive with no CGPA rule at all, B20); this says what is wrong instead. Pure, so node:test runs it.

/** Null when the box is empty (no cut-off) or holds a number from 0 to 10; else one short line for the officer. */
export function cutoffProblem(raw: string, what: "CGPA" | "score"): string | null {
  const t = raw.trim();
  if (t === "") return null;
  const n = Number(t);
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t) || !Number.isFinite(n) || n > 10) return `${what} must be a number from 0 to 10, like 7.5.`;
  return null;
}
