import assert from "node:assert/strict";
import { test } from "node:test";

import { addMoney, consolidateInr, formatAmount, formatMoneyTotal, INR_PER_USD, NO_MONEY, sumMoney, consolidateUsd, formatChartMinor } from "./currency.ts";

test("the fixed business rate is 1 USD = ₹100", () => {
  assert.equal(INR_PER_USD, 100);
});

test("addMoney keeps the two currencies apart, and does not mutate", () => {
  const a = addMoney(NO_MONEY, 250_000, "INR");
  const b = addMoney(a, 4_500, "USD");
  assert.deepEqual(b, { inr: 250_000, usd: 4_500 });
  assert.deepEqual(NO_MONEY, { inr: 0, usd: 0 });
  assert.deepEqual(addMoney(b, null, "USD"), b);
  assert.deepEqual(addMoney(b, 100, null), { inr: 250_100, usd: 4_500 });
  assert.deepEqual(addMoney(b, 100, "usd"), { inr: 250_000, usd: 4_600 });
});

test("consolidateInr converts USD cents at ₹100 per dollar and flags approx only when USD is present", () => {
  // $100.00 = 10_000 cents = ₹10,000 = 1_000_000 paise
  assert.deepEqual(consolidateInr({ inr: 0, usd: 10_000 }), { minor: 1_000_000, approx: true });
  assert.deepEqual(consolidateInr({ inr: 250_000, usd: 0 }), { minor: 250_000, approx: false });
  assert.deepEqual(consolidateInr({ inr: 250_000, usd: 10_000 }), { minor: 1_250_000, approx: true });
});

test("a USD amount shown in INR says approx., an INR amount never does", () => {
  assert.equal(formatAmount(10_000, "USD", true), "₹10,000 (approx.)");
  assert.equal(formatAmount(10_000, "USD", false), "$100");
  assert.equal(formatAmount(250_000, "INR", true), "₹2,500");
  assert.equal(formatAmount(250_000, "INR", false), "₹2,500");
});

test("totals: split shows both currencies; INR mode adds (approx.) whenever any USD is inside", () => {
  assert.equal(formatMoneyTotal({ inr: 250_000, usd: 10_000 }, false), "₹2,500 + $100");
  assert.equal(formatMoneyTotal({ inr: 250_000, usd: 10_000 }, true), "₹12,500 (approx.)");
  assert.equal(formatMoneyTotal({ inr: 250_000, usd: 0 }, true), "₹2,500");
  assert.equal(formatMoneyTotal({ inr: 0, usd: 10_000 }, false), "$100");
  assert.equal(formatMoneyTotal(NO_MONEY, true), "₹0");
});

test("sumMoney adds per currency", () => {
  assert.deepEqual(sumMoney({ inr: 1, usd: 2 }, { inr: 10, usd: 20 }), { inr: 11, usd: 22 });
});

test("the USD view converts rupees at ₹100 = $1 and says approx. when anything was converted", () => {
  assert.equal(formatMoneyTotal({ inr: 0, usd: 45_000 }, "usd"), "$450");
  assert.equal(formatMoneyTotal({ inr: 1_00_000_00, usd: 45_000 }, "usd"), "$1,450 (approx.)");
  assert.equal(formatMoneyTotal({ inr: 1_00_000_00, usd: 45_000 }, "inr"), "₹1,45,000 (approx.)");
  assert.equal(formatMoneyTotal({ inr: 1_00_000_00, usd: 45_000 }, "split"), "₹1,00,000 + $450");
  assert.equal(consolidateUsd({ inr: 250_000, usd: 100 }).minor, 2_600);
  assert.equal(formatChartMinor(10_000, "usd"), "$1");
  assert.equal(formatChartMinor(10_000, "inr"), "₹100");
});
