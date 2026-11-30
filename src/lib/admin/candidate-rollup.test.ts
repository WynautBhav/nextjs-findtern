import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateBucketTotals, candidateRollup } from "./candidate-rollup.ts";

const ft = { fullTimeOffer: { annualCtc: 600000 } };
const p = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  status,
  bucket: (status === "sent" ? "pending" : status) as "pending" | "accepted" | "hired" | "rejected" | "withdrawn" | "expired",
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

test("tiles add up offers per outcome over the candidates shown, so each tile is its column's total", () => {
  const out = candidateRollup([
    ...rows,
    p("d", "sent", { internId: "i2" }),
    p("e", "sent", { internId: "i2" }),
    p("f", "hired", { internId: "i3" }),
    p("g", "withdrawn", { internId: "i3" }),
  ]);
  const one = out.find((c) => c.internId === "i1")!;
  assert.deepEqual(one.buckets, { pending: 1, accepted: 1, hired: 0, rejected: 1, withdrawn: 0, expired: 0 });
  // i1 has one pending offer and i2 has two: 3 offers, not 2 candidates.
  const totals = candidateBucketTotals(out);
  assert.deepEqual(totals, { pending: 3, accepted: 1, hired: 1, rejected: 1, withdrawn: 1, expired: 0 });
  // The six outcomes add up to Total sent (every offer once).
  assert.equal(Object.values(totals).reduce((a, b) => a + b, 0), out.reduce((a, c) => a + c.received, 0));
});
