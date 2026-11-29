import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateRollup } from "./candidate-rollup.ts";

const ft = { fullTimeOffer: { annualCtc: 600000 } };
const p = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  status,
  currency: "INR",
  offerDetails: {},
  createdAt: new Date("2026-10-10T10:00:00Z"),
  internId: "i1",
  internFirstName: "Asha",
  internLastName: "Rao",
  internEmail: "asha@example.com",
  internPhone: null,
  companyName: "Acme",
  ...over,
});

// One candidate: 2 internship offers (one accepted, one open) and 1 full-time offer (declined).
const rows = [p("a", "accepted"), p("b", "sent"), p("c", "rejected", { offerDetails: ft })];

test("candidate rollup: Full-time counts only the full-time offer, Internship only the internships", () => {
  const [full] = candidateRollup(rows, "fulltime");
  assert.deepEqual([full.received, full.won, full.lost, full.open], [1, 0, 1, 0]);
  const [intern] = candidateRollup(rows, "internship");
  assert.deepEqual([intern.received, intern.won, intern.lost, intern.open], [2, 1, 0, 1]);
  assert.deepEqual(candidateRollup(rows, "")[0].received, 3);
});

test("candidate rollup: a candidate with no offer of the picked type drops out", () => {
  assert.deepEqual(candidateRollup([p("a", "sent")], "fulltime"), []);
});
