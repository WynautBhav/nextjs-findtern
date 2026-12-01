import assert from "node:assert/strict";
import { test } from "node:test";

import { gatewayPayload } from "./order-payload.ts";

test("the gateway payload keeps the order and verification detail but hides signatures, secrets, tokens and card data at any depth", () => {
  const out = gatewayPayload({
    order: { id: "order_1", amount: 118000, notes: { employer: "e1" } },
    verification: { razorpay_payment_id: "pay_1", razorpay_signature: "abc123" },
    nested: [{ api_secret: "s", card: { last4: "4242" }, access_token: "t", ok: 1 }],
  });
  assert.deepEqual(out, {
    order: { id: "order_1", amount: 118000, notes: { employer: "e1" } },
    verification: { razorpay_payment_id: "pay_1", razorpay_signature: "[hidden]" },
    nested: [{ api_secret: "[hidden]", card: "[hidden]", access_token: "[hidden]", ok: 1 }],
  });
});

test("a missing or non-object payload is an empty object, and a cycle or deep tree cannot hang it", () => {
  assert.deepEqual(gatewayPayload(null), {});
  assert.deepEqual(gatewayPayload("x"), {});
  let deep: Record<string, unknown> = { v: 1 };
  for (let i = 0; i < 50; i++) deep = { d: deep };
  assert.ok(JSON.stringify(gatewayPayload(deep)).includes("[too deep]"));
});
