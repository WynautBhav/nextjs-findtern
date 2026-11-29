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

test("candidate rollup: Internship and Full-time columns split Received by offer type", () => {
  const [c] = candidateRollup(rows);
  assert.deepEqual([c.received, c.internship, c.fullTime, c.won, c.lost, c.open], [3, 2, 1, 1, 1, 1]);
});

test("candidate rollup: two candidates keep separate type counts", () => {
  const out = candidateRollup([...rows, p("d", "sent", { internId: "i2", offerDetails: ft }), p("e", "sent", { internId: "i2", offerDetails: ft })]);
  const two = out.find((c) => c.internId === "i2")!;
  assert.deepEqual([two.received, two.internship, two.fullTime], [2, 0, 2]);
});
