import assert from "node:assert/strict";
import { test } from "node:test";

import { employerMoneyCard } from "./employer-money.ts";

test("both currencies: one ₹ figure at ₹100 = $1 and the split underneath", () => {
  assert.deepEqual(employerMoneyCard({ inr: 1_200_000, usd: 45_000 }), { valueMinor: 5_700_000, split: "₹12,000 + $450", approx: true });
});

test("rupees only: the figure is exact and there is nothing to split", () => {
  assert.deepEqual(employerMoneyCard({ inr: 250_000, usd: 0 }), { valueMinor: 250_000, split: null, approx: false });
});

test("dollars only: converted, flagged approx, split shows the dollars", () => {
  assert.deepEqual(employerMoneyCard({ inr: 0, usd: 10_000 }), { valueMinor: 1_000_000, split: "$100", approx: true });
});

test("nothing: zero, no split", () => {
  assert.deepEqual(employerMoneyCard({ inr: 0, usd: 0 }), { valueMinor: 0, split: null, approx: false });
});
