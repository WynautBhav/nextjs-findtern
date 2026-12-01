import assert from "node:assert/strict";
import { test } from "node:test";

import { billedByHire } from "./hire-billing.ts";

const hire = (id: string, employerId: string, status: string, offerDetails: unknown, currency = "INR") => ({ id, employerId, internId: "i-" + id, projectId: "p1", status, offerDetails, currency });
const order = (id: string, employerId: string, amountMinor: number, ids: string[], currency = "INR") => ({
  id, employerId, status: "paid", amountMinor, currency, paidAt: "2026-02-01", createdAt: null, raw: { notes: { paymentMode: "total", proposalIds: ids } },
});

test("amount billed per hire: what each company paid for it, in the hire's own currency (never converted); completed hires count; a hire with no order has nothing recorded", () => {
  const out = billedByHire(
    [
      hire("a", "e1", "hired", { monthlyAmount: 10000, duration: "1m" }),
      hire("b", "e1", "completed", { monthlyAmount: 5000, duration: "1m" }), // finished internship: still billed
      hire("c", "e2", "hired", { monthlyAmount: 100, duration: "1m" }, "USD"), // dollars stay dollars
      hire("d", "e2", "hired", { fullTimeOffer: { ctc: 600000 } }), // no order on file
    ],
    [order("o1", "e1", 1_000_000, ["a"]), order("o2", "e1", 500_000, ["b"]), order("o3", "e2", 10_000, ["c"], "USD")],
  );
  assert.deepEqual(out.get("a"), { minor: 1_000_000, currency: "INR" });
  assert.deepEqual(out.get("b"), { minor: 500_000, currency: "INR" });
  assert.deepEqual(out.get("c"), { minor: 10_000, currency: "USD" }); // $100, not ₹10,000
  // No order linked to the hire: nothing is on file, so no amount (never a made-up ₹0).
  assert.equal(out.has("d"), false);
  assert.equal(out.size, 3);
});

test("an active, priced hire whose company paid an order that names no hire has no billed amount on file", () => {
  const unlinked = { id: "o9", employerId: "e9", status: "paid", amountMinor: 4_020_000, currency: "INR", paidAt: "2026-11-03", createdAt: null, raw: {} };
  const out = billedByHire([hire("x", "e9", "hired", { monthlyAmount: 35200, totalPrice: 40200, duration: "1m" })], [unlinked]);
  assert.equal(out.has("x"), false);
});
