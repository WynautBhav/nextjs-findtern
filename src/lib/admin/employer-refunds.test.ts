import assert from "node:assert/strict";
import test from "node:test";

import { employerRefundLedger } from "./employer-refunds.ts";

const order = (id: string, employerId: string, currency: string, amountMinor: number, refunds: unknown[], status = "paid") => ({ id, orderId: `order_${id}`, employerId, companyName: `Co ${employerId}`, currency, amountMinor, status, raw: { refunds } });

test("every processed refund is listed, manual ones with reference and reason, and per-company totals keep ₹ and $ apart", () => {
  const l = employerRefundLedger([
    order("o1", "e1", "INR", 4_400_000, [{ id: "rfnd_1", amountMinor: 400_000, status: "processed", at: "2026-11-02T10:00:00Z" }]),
    order("o2", "e1", "INR", 4_400_000, [{ id: "manual_k1", amountMinor: 100_000, status: "processed", at: "2026-11-30", source: "manual", reference: "UTR9", reason: "Short month" }]),
    order("o3", "e1", "USD", 160_000, [{ id: "manual_k2", amountMinor: 20_000, status: "processed", at: "2026-11-20", source: "manual", reference: "WIRE1", reason: "Left" }]),
    order("o4", "e2", "INR", 2_000_000, [{ id: "rfnd_x", amountMinor: 500_000, status: "failed" }]),
    order("o5", "e2", "INR", 2_000_000, []),
  ]);
  assert.equal(l.rows.length, 3);
  assert.deepEqual(l.rows.map((r) => r.refundId), ["manual_k1", "manual_k2", "rfnd_1"], "newest first");
  const manual = l.rows.find((r) => r.refundId === "manual_k1")!;
  assert.equal(manual.source, "manual");
  assert.equal(manual.reference, "UTR9");
  assert.equal(manual.reason, "Short month");
  assert.equal(l.rows.find((r) => r.refundId === "rfnd_1")!.source, "razorpay");
  assert.deepEqual(l.byCompany, [{ employerId: "e1", companyName: "Co e1", inrMinor: 500_000, usdMinor: 20_000, count: 3 }]);
  assert.deepEqual(l.totals, { inrMinor: 500_000, usdMinor: 20_000 });
});

test("totals equal the refunded amounts the order view counts (never more than was paid)", () => {
  const l = employerRefundLedger([order("o1", "e1", "INR", 100_000, [{ id: "a", amountMinor: 80_000, status: "processed" }, { id: "b", amountMinor: 80_000, status: "processed" }])]);
  assert.equal(l.totals.inrMinor, 100_000, "capped at paid, as orderRefunds caps it");
});
