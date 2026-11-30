import test from "node:test";
import assert from "node:assert/strict";
import { presentFeaturedSkills } from "./featured-present.ts";

const row = (title: string, resourceCount: number, metaText: string | null = null) => ({ title, resourceCount, metaText });

test("the same bench is shown once, first row wins", () => {
  const out = presentFeaturedSkills([row("BDE", 2), row("Sales", 1), row("bde ", 2), row("B  D E", 0)]);
  assert.deepEqual(out.map((r) => r.title), ["BDE", "Sales", "B  D E"]);
});

test("title spacing and case collapse for the duplicate check only, the shown title is untouched", () => {
  const out = presentFeaturedSkills([row("Full  Stack", 3), row("full stack", 3)]);
  assert.deepEqual(out.map((r) => r.title), ["Full  Stack"]);
});

test("benches with students come first, admin order kept inside each group", () => {
  const out = presentFeaturedSkills([row("A", 0), row("B", 2), row("C", 0), row("D", 5)]);
  assert.deepEqual(out.map((r) => r.title), ["B", "D", "A", "C"]);
});

test("nothing is hidden: empty benches stay, only reordered", () => {
  assert.equal(presentFeaturedSkills([row("A", 0), row("B", 0)]).length, 2);
});

test("a row with no title is dropped", () => {
  assert.deepEqual(presentFeaturedSkills([row("  ", 3), row("Sales", 1)]).map((r) => r.title), ["Sales"]);
});

test("blank, punctuation-only and the literal field label are not shown as a caption", () => {
  const out = presentFeaturedSkills([row("A", 1, "  "), row("B", 1, ",,"), row("C", 1, "Caption"), row("D", 1, " caption "), row("E", 1, "Remote ready")]);
  assert.deepEqual(out.map((r) => r.metaText), [null, null, null, null, "Remote ready"]);
});

test("does not mutate its input", () => {
  const input = [row("A", 0, "Caption"), row("B", 1)];
  const copy = JSON.parse(JSON.stringify(input));
  presentFeaturedSkills(input);
  assert.deepEqual(input, copy);
});
