import assert from "node:assert/strict";
import { test } from "node:test";

import { payoutReceiptHtml, payoutReceiptNumber } from "./payout-receipt.ts";

const base = { id: "abc-123-def-4567890a", internName: "Asha <b>Rao</b>", amountMinor: 1_250_000, currency: "INR", paidAt: new Date("2026-11-20T06:30:00Z"), referenceId: "UTR123", paymentId: "pay_9", label: "Stipend", sellerName: "Findtern" };

test("the receipt shows amount, date, reference and payment id, escaped", () => {
  const html = payoutReceiptHtml(base);
  assert.match(html, /₹12,500/);
  assert.match(html, /20 November 2026/);
  assert.match(html, /UTR123/);
  assert.match(html, /pay_9/);
  assert.ok(!html.includes("<b>Rao"), "names are escaped");
  assert.match(html, /not a tax invoice/);
});

test("the number is stable per payout, a USD payout reads in dollars, no payment id means no row", () => {
  assert.equal(payoutReceiptNumber(base.id), "PAY-4567890A");
  const html = payoutReceiptHtml({ ...base, currency: "USD", amountMinor: 50_000, paymentId: null });
  assert.match(html, /\$500/);
  assert.ok(!html.includes("Payment ID"));
});
