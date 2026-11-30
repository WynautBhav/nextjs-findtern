import assert from "node:assert/strict";
import { test } from "node:test";

import { faqAudience, splitFaqByAudience } from "./faq-audience.ts";

test("faqAudience: trims, ignores case, defaults to intern", () => {
  assert.equal(faqAudience("Employer "), "employer");
  assert.equal(faqAudience(" COLLEGE"), "college");
  assert.equal(faqAudience("Colleges"), "college");
  assert.equal(faqAudience("Intern"), "intern");
  assert.equal(faqAudience("general"), "intern");
  assert.equal(faqAudience(""), "intern");
});

test("splitFaqByAudience: each row lands in exactly one list and keeps its order", () => {
  const rows = [
    { id: "1", category: "College" },
    { id: "2", category: "Intern" },
    { id: "3", category: "Employer " },
    { id: "4", category: "college" },
    { id: "5", category: "oops" },
  ];
  const { intern, employer, college } = splitFaqByAudience(rows);
  assert.deepEqual(college.map((r) => r.id), ["1", "4"]);
  assert.deepEqual(employer.map((r) => r.id), ["3"]);
  assert.deepEqual(intern.map((r) => r.id), ["2", "5"]);
  assert.equal(intern.length + employer.length + college.length, rows.length);
});

test("splitFaqByAudience: empty input gives three empty lists", () => {
  assert.deepEqual(splitFaqByAudience([]), { intern: [], employer: [], college: [] });
});
