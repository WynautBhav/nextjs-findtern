import assert from "node:assert/strict";
import { test } from "node:test";

import { orderProposalIds } from "./order-ids.ts";

/**
 * 30 Nov 2026: four parsers read "which offers does this employer order pay for" with different rules (billing-plan,
 * company-ledger, stipend-dues, order-ids), so a legacy order paid one placement on one screen and none on another.
 * orderProposalIds is now the only one; it must read every shape any of them read.
 */
test("reads the id list from every place an order has carried it", () => {
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: ["a", "b"] } }), ["a", "b"]);
  assert.deepEqual(orderProposalIds({ order: { notes: { proposalIds: ["c"] } } }), ["c"]);
  assert.deepEqual(orderProposalIds({ notes: { proposal_ids: ["d"] } }), ["d"]);
  assert.deepEqual(orderProposalIds({ proposalIds: ["e"] }), ["e"]);
  assert.deepEqual(orderProposalIds({ proposal_ids: ["f"] }), ["f"]);
});

test("reads a JSON string, a comma list and a single legacy id", () => {
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: '["g","h"]' } }), ["g", "h"]);
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: "i, j" } }), ["i", "j"]);
  assert.deepEqual(orderProposalIds({ notes: { proposalId: "k" } }), ["k"]);
  assert.deepEqual(orderProposalIds({ notes: { proposal_id: "l" } }), ["l"]);
});

test("names nothing for a subscription, a grant or junk", () => {
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: [] } }), []);
  assert.deepEqual(orderProposalIds({ kind: "employer_subscription", proposalId: "m" }), []); // a grant is not a hire payment
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: "[broken" } }), []);
  assert.deepEqual(orderProposalIds(null), []);
  assert.deepEqual(orderProposalIds({ notes: { proposalIds: [" n ", "", null] } }), ["n"]);
});
