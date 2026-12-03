import { test } from "node:test";
import assert from "node:assert/strict";

import { compareValues, nextSorts, parseUrlSorts, sortRows, urlSortParams } from "./multi-sort.ts";

test("a click makes the column first and keeps the earlier keys as tie-breakers", () => {
  let s = nextSorts([], "amount", { firstDir: "desc" });
  assert.deepEqual(s, [{ key: "amount", dir: "desc" }]);
  s = nextSorts(s, "date");
  assert.deepEqual(s, [{ key: "date", dir: "asc" }, { key: "amount", dir: "desc" }]);
  s = nextSorts(s, "date");
  assert.deepEqual(s, [{ key: "date", dir: "desc" }, { key: "amount", dir: "desc" }]);
  s = nextSorts(s, "amount");
  assert.deepEqual(s, [{ key: "amount", dir: "asc" }, { key: "date", dir: "desc" }]);
});

test("shift-click adds a key in place, flips it on a second shift-click, and caps at three", () => {
  let s = nextSorts([{ key: "a", dir: "asc" }], "b", { additive: true });
  s = nextSorts(s, "c", { additive: true });
  s = nextSorts(s, "d", { additive: true });
  assert.deepEqual(s.map((x) => x.key), ["a", "b", "c"]);
  s = nextSorts(s, "b", { additive: true });
  assert.deepEqual(s[1], { key: "b", dir: "desc" });
});

test("missing values sort last both ways; numbers compare as numbers", () => {
  assert.ok(compareValues(null, 5, "asc") > 0);
  assert.ok(compareValues(null, 5, "desc") > 0);
  assert.ok(compareValues(9, 10, "asc") < 0);
  assert.ok(compareValues("Month 2", "Month 10", "asc") < 0);
});

test("sorts by heat, then by date, stably", () => {
  const rows = [
    { id: 1, heat: 2, date: "2026-12-05" },
    { id: 2, heat: 3, date: "2026-12-09" },
    { id: 3, heat: 2, date: "2026-12-01" },
    { id: 4, heat: 3, date: "2026-12-09" },
    { id: 5, heat: null, date: "2026-11-01" },
  ];
  const out = sortRows(rows, [{ key: "heat", dir: "desc" }, { key: "date", dir: "asc" }], (r, k) => r[k as "heat" | "date"]);
  assert.deepEqual(out.map((r) => r.id), [2, 4, 3, 1, 5]);
});

test("URL sorts round-trip, keep the old sort/dir pair working, and drop unknown keys", () => {
  assert.deepEqual(parseUrlSorts({ sort: "total", dir: "asc" }), [{ key: "total", dir: "asc" }]);
  const s = parseUrlSorts({ sort: "date", dir: "desc", then: "total:asc,evil:asc,date:asc" }, ["date", "total"]);
  assert.deepEqual(s, [{ key: "date", dir: "desc" }, { key: "total", dir: "asc" }]);
  assert.deepEqual(urlSortParams(s), { sort: "date", dir: "desc", then: "total:asc" });
  assert.deepEqual(parseUrlSorts({}), []);
});
