import assert from "node:assert/strict";
import { test } from "node:test";

import { candidateInrMinor, candidateInrTotal, gatewayMinor, inrRow } from "./candidate-money.ts";

test("a USD amount becomes rupees at ₹100 = $1; rupees pass through", () => {
  assert.equal(candidateInrMinor(14_900, "USD"), 1_490_000); // $149.00 -> ₹14,900.00
  assert.equal(candidateInrMinor(14_900, "usd"), 1_490_000);
  assert.equal(candidateInrMinor(1_249_900, "INR"), 1_249_900);
  assert.equal(candidateInrMinor(500, null), 500);
  assert.equal(candidateInrMinor(null, "USD"), 0);
  assert.equal(candidateInrMinor(Number.NaN, "USD"), 0);
});

test("a total over mixed-currency rows is one rupee figure", () => {
  assert.equal(candidateInrTotal([{ amountMinor: 1_000, currency: "INR" }, { amountMinor: 50, currency: "USD" }, { amountMinor: 25, currency: null }]), 6_025);
  assert.equal(candidateInrTotal([]), 0);
});

test("gatewayMinor turns a rupee figure back into the payment's own currency for the gateway", () => {
  assert.equal(gatewayMinor(1_490_000, "USD"), 14_900);
  assert.equal(gatewayMinor(1_490_000, "INR"), 1_490_000);
  assert.equal(gatewayMinor(candidateInrMinor(14_900, "USD"), "USD"), 14_900);
});

test("inrRow rewrites a stored row as rupees and keeps every other field", () => {
  assert.deepEqual(inrRow({ id: "p1", amountMinor: 14_900, currency: "USD", status: "paid" }), { id: "p1", amountMinor: 1_490_000, currency: "INR", status: "paid" });
  assert.deepEqual(inrRow({ id: "p2", amountMinor: 500, currency: null }), { id: "p2", amountMinor: 500, currency: "INR" });
});
