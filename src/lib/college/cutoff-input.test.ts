import assert from "node:assert/strict";
import test from "node:test";

import { cutoffProblem } from "./cutoff-input.ts";

test("B20: a cut-off that is not a plain 0-10 number is an error, not silently dropped", () => {
  for (const bad of ["7,5", "abc", "7.5.1", "-1", "11", "10.01", "7 5", "1e1", "Infinity", "NaN", "."]) assert.notEqual(cutoffProblem(bad, "CGPA"), null, bad);
  assert.equal(cutoffProblem("7,5", "CGPA"), "CGPA must be a number from 0 to 10, like 7.5.");
  assert.equal(cutoffProblem("x", "score"), "score must be a number from 0 to 10, like 7.5.");
});

test("B20: empty means no cut-off, and real numbers pass", () => {
  for (const ok of ["", "  ", ".5", "7.", "0", "7", "7.5", "8.50", " 9 ", "10"]) assert.equal(cutoffProblem(ok, "CGPA"), null, JSON.stringify(ok));
});
