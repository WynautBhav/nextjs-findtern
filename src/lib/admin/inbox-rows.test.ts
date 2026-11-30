import assert from "node:assert/strict";
import { test } from "node:test";

import { keepTouchedRows } from "./inbox-rows.ts";

const r = (id: string, isRead = false) => ({ id, isRead });

test("a row read in this view stays, in its place, after the server drops it from Unread", () => {
  const current = [r("a"), r("b", true), r("c")];
  const server = [r("a"), r("c"), r("d")];
  assert.deepEqual(keepTouchedRows(server, current, new Set(["b"])).map((x) => x.id), ["a", "b", "c", "d"]);
});

test("rows the server still returns use the server's copy; untouched dropped rows go", () => {
  const out = keepTouchedRows([r("a", true), r("c")], [r("a"), r("b"), r("c")], new Set(["a"]));
  assert.deepEqual(out, [r("a", true), r("c")]);
});

test("nothing touched: the server's rows exactly", () => {
  const server = [r("x")];
  assert.equal(keepTouchedRows(server, [r("y")], new Set()), server);
});

test("a touched row that was deleted is not brought back", () => {
  assert.deepEqual(keepTouchedRows([r("a")], [r("a")], new Set(["gone"])), [r("a")]);
});
