import assert from "node:assert/strict";
import test from "node:test";

import { gstOf } from "../admin/gst-split.ts";
import { formatCreditNoteNumber, planCreditNote, type OriginalFacts } from "./plan.ts";

const rajasthan = { state: "Rajasthan", country: "India" };
const maharashtra = { state: "Maharashtra", country: "India" };
const original = (over: Partial<OriginalFacts> = {}): OriginalFacts => ({ status: "paid", amountMinor: 118_000, currency: "INR", buyer: rajasthan, ...over });

test("credit note number is CN- then the IST day and the running serial", () => {
  assert.equal(formatCreditNoteNumber(new Date("2026-12-01T19:00:00Z"), 7), "CN-021226-07");
});

test("a Rajasthan buyer's credit is CGST + SGST, any other state IGST, a dollar buyer no GST", () => {
  const rj = planCreditNote(original(), 0, { amountMinor: 118_000, currency: "INR" });
  assert.equal(rj.kind, "ok");
  if (rj.kind === "ok") assert.deepEqual([rj.split.mode, rj.split.baseMinor, rj.split.cgstMinor, rj.split.sgstMinor, rj.split.igstMinor], ["intra", 100_000, 9_000, 9_000, 0]);
  const mh = planCreditNote(original({ buyer: maharashtra }), 0, { amountMinor: 118_000, currency: "INR" });
  if (mh.kind === "ok") assert.deepEqual([mh.split.mode, mh.split.cgstMinor, mh.split.sgstMinor, mh.split.igstMinor], ["inter", 0, 0, 18_000]);
  else assert.fail("expected ok");
  const usd = planCreditNote(original({ currency: "USD", buyer: { country: "United States" } }), 0, { amountMinor: 50_000, currency: "USD" });
  if (usd.kind === "ok") assert.deepEqual([usd.split.mode, usd.split.baseMinor, usd.split.igstMinor + usd.split.cgstMinor + usd.split.sgstMinor], ["export", 50_000, 0]);
  else assert.fail("expected ok");
});

test("crediting the whole invoice reverses exactly the GST that was charged; the parts add up to the amount", () => {
  const o = original({ amountMinor: 99_999 });
  const plan = planCreditNote(o, 0, { amountMinor: 99_999, currency: "INR" });
  assert.equal(plan.kind, "ok");
  if (plan.kind !== "ok") return;
  assert.deepEqual(plan.split, gstOf(99_999, "INR", rajasthan));
  assert.equal(plan.split.baseMinor + plan.split.cgstMinor + plan.split.sgstMinor + plan.split.igstMinor, 99_999);
});

test("the total of credit notes against one invoice can never pass the invoice amount", () => {
  assert.deepEqual(planCreditNote(original(), 100_000, { amountMinor: 18_001, currency: "INR" }), { kind: "over_cap", leftMinor: 18_000 });
  assert.equal(planCreditNote(original(), 100_000, { amountMinor: 18_000, currency: "INR" }).kind, "ok");
  assert.deepEqual(planCreditNote(original(), 118_000, { amountMinor: 1, currency: "INR" }), { kind: "over_cap", leftMinor: 0 });
});

test("a credit note is in the invoice's currency", () => {
  assert.equal(planCreditNote(original(), 0, { amountMinor: 100, currency: "USD" }).kind, "wrong_currency");
  assert.equal(planCreditNote(original({ currency: "USD" }), 0, { amountMinor: 100, currency: "INR" }).kind, "wrong_currency");
});

test("zero, negative, fractional and non-numeric amounts are invalid", () => {
  for (const amountMinor of [0, -5, 10.5, Number.NaN, Infinity, "100" as unknown as number]) {
    assert.equal(planCreditNote(original(), 0, { amountMinor, currency: "INR" }).kind, "invalid", String(amountMinor));
  }
});

test("only an invoice that was paid can be credited", () => {
  for (const status of ["created", "pending", "failed", "void", "cancelled"]) assert.equal(planCreditNote(original({ status }), 0, { amountMinor: 100, currency: "INR" }).kind, "not_paid", status);
  for (const status of ["paid", "partially_refunded", "refunded"]) assert.equal(planCreditNote(original({ status }), 0, { amountMinor: 100, currency: "INR" }).kind, "ok", status);
});
