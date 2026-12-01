import assert from "node:assert/strict";
import { test } from "node:test";

import { billedByHire } from "./hire-billing.ts";

const hire = (id: string, employerId: string, status: string, offerDetails: unknown, currency = "INR") => ({ id, employerId, internId: "i-" + id, projectId: "p1", status, offerDetails, currency });
const order = (id: string, employerId: string, amountMinor: number, ids: string[], currency = "INR") => ({
  id, employerId, status: "paid", amountMinor, currency, paidAt: "2026-02-01", createdAt: null, raw: { notes: { paymentMode: "total", proposalIds: ids } },
});

test("amount billed per hire: what each company paid for it, in rupees; completed hires count; a hire with no order has nothing recorded", () => {
  const out = billedByHire(
    [
      hire("a", "e1", "hired", { monthlyAmount: 10000, duration: "1m" }),
      hire("b", "e1", "completed", { monthlyAmount: 5000, duration: "1m" }), // finished internship: still billed
      hire("c", "e2", "hired", { monthlyAmount: 100, duration: "1m" }, "USD"), // dollars -> rupees at 100/$
      hire("d", "e2", "hired", { fullTimeOffer: { ctc: 600000 } }), // no order on file
    ],
    [order("o1", "e1", 1_000_000, ["a"]), order("o2", "e1", 500_000, ["b"]), order("o3", "e2", 10_000, ["c"], "USD")],
  );
  assert.equal(out.get("a"), 1_000_000);
  assert.equal(out.get("b"), 500_000);
  assert.equal(out.get("c"), 1_000_000); // $100 -> ₹10,000
  assert.equal(out.get("d"), 0);
  assert.equal(out.size, 4);
});
