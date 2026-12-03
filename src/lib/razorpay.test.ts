import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { buildRefundRequest, createOrder, createRefund, fetchGatewayPaid, fetchGatewayRefund, listGatewayPaymentRefunds, razorpayApiBase, razorpayConfigured, refundReceipt } from "./razorpay.ts";

const realFetch = globalThis.fetch;
const env = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET };
afterEach(() => {
  globalThis.fetch = realFetch;
  if (env.id === undefined) delete process.env.RAZORPAY_KEY_ID;
  else process.env.RAZORPAY_KEY_ID = env.id;
  if (env.secret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
  else process.env.RAZORPAY_KEY_SECRET = env.secret;
});

test("an order asks Razorpay to capture the payment itself, like the legacy app", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "secret";
  let sent: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ id: "order_abc123", amount: 250000, currency: "INR" }), { status: 200 });
  }) as typeof fetch;

  const order = await createOrder({ amountMinor: 250000, currency: "INR", receipt: "employer_abcd1234_xyz", notes: { proposalIds: ["a", "b"] } });
  assert.equal(order.id, "order_abc123");
  assert.ok(sent, "a request was made");
  assert.equal((sent as Record<string, unknown>).payment_capture, 1);
  assert.equal((sent as Record<string, unknown>).amount, 250000);
  assert.equal((sent as Record<string, unknown>).currency, "INR");
});

test("razorpayApiBase: the real host unless a loopback stub is named outside production", () => {
  const REAL = "https://api.razorpay.com";
  assert.equal(razorpayApiBase({}), REAL);
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "http://127.0.0.1:4346" }), "http://127.0.0.1:4346");
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "http://localhost:4346/x" }), "http://localhost:4346");
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "http://127.0.0.1:4346", VERCEL_ENV: "production" }), REAL, "ignored in production");
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "https://evil.example" }), REAL);
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "http://127.0.0.1.evil.example" }), REAL);
  assert.equal(razorpayApiBase({ RAZORPAY_API_BASE: "not a url" }), REAL);
});

test("refundReceipt matches what buildRefundRequest sends", () => {
  const key = `refund:${"p".repeat(60)}:1`;
  assert.equal(refundReceipt(key), key.slice(0, 40));
  assert.equal(buildRefundRequest({ paymentId: "pay_abc", amountMinor: 100, idempotencyKey: key }).body.receipt, refundReceipt(key));
});

test("razorpayConfigured needs both keys, non-blank", () => {
  assert.equal(razorpayConfigured({}), false);
  assert.equal(razorpayConfigured({ RAZORPAY_KEY_ID: "a", RAZORPAY_KEY_SECRET: " " }), false);
  assert.equal(razorpayConfigured({ RAZORPAY_KEY_ID: "a", RAZORPAY_KEY_SECRET: "b" }), true);
});

test("gateway reads: GET only, basic auth, 404 is null, errors carry no keys, odd ids refused before any call", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_idkey";
  process.env.RAZORPAY_KEY_SECRET = "topsecretvalue";
  const seen: { url: string; method?: string }[] = [];
  const reply = (status: number, body: unknown) => {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method });
      assert.ok(String((init?.headers as Record<string, string>).Authorization).startsWith("Basic "));
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
  };
  reply(200, { id: "rfnd_1", status: "processed", amount: 5000, payment_id: "pay_1", receipt: "r" });
  assert.deepEqual(await fetchGatewayRefund("rfnd_1"), { id: "rfnd_1", status: "processed", amountMinor: 5000, paymentId: "pay_1", receipt: "r" });
  reply(404, { error: { description: "nope" } });
  assert.equal(await fetchGatewayRefund("rfnd_2"), null);
  reply(502, { error: { description: "bad gateway rzp_test_idkey" } });
  await assert.rejects(fetchGatewayRefund("rfnd_3"), (e: Error) => /502/.test(e.message) && !e.message.includes("topsecretvalue"));
  reply(200, { items: [{ id: "rfnd_9", status: "pending", amount: 1 }, { nonsense: true }] });
  assert.deepEqual((await listGatewayPaymentRefunds("pay_1")).map((r) => r.id), ["rfnd_9"]);
  await assert.rejects(fetchGatewayRefund("rfnd_1/../../orders"));
  await assert.rejects(listGatewayPaymentRefunds("pay_1/refund"));
  assert.ok(seen.every((c) => c.method === "GET" && c.url.startsWith("https://api.razorpay.com/")));
  assert.equal(seen.length, 4);
});

test("fetchGatewayPaid: what Razorpay itself says was paid on that payment, in minor units", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_k";
  process.env.RAZORPAY_KEY_SECRET = "s";
  let url = "";
  globalThis.fetch = (async (u: string) => {
    url = String(u);
    return new Response(JSON.stringify({ id: "pay_A1", order_id: "order_X", amount: 3520000, currency: "INR", status: "captured" }), { status: 200 });
  }) as typeof fetch;
  assert.deepEqual(await fetchGatewayPaid("order_X", "pay_A1"), { amountMinor: 3520000, currency: "INR" });
  assert.match(url, /\/v1\/payments\/pay_A1$/);
});

test("fetchGatewayPaid: a payment that belongs to a different order says no amount, so settle refuses it", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_k";
  process.env.RAZORPAY_KEY_SECRET = "s";
  globalThis.fetch = (async () => new Response(JSON.stringify({ id: "pay_A1", order_id: "order_OTHER", amount: 100, currency: "INR" }), { status: 200 })) as typeof fetch;
  assert.deepEqual(await fetchGatewayPaid("order_X", "pay_A1"), { amountMinor: null, currency: "INR" });
});

test("fetchGatewayPaid: Razorpay unreachable, unknown payment or no keys reads null (the signature alone stands), never throws", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_k";
  process.env.RAZORPAY_KEY_SECRET = "s";
  globalThis.fetch = (async () => { throw new Error("network down"); }) as typeof fetch;
  assert.equal(await fetchGatewayPaid("order_X", "pay_A1"), null);
  globalThis.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
  assert.equal(await fetchGatewayPaid("order_X", "pay_A1"), null);
  assert.equal(await fetchGatewayPaid("order_X", "../evil"), null);
  delete process.env.RAZORPAY_KEY_ID;
  assert.equal(await fetchGatewayPaid("order_X", "pay_A1"), null);
});

test("orders and refunds go where reads go: the loopback stub outside production, Razorpay otherwise", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "secret";
  const saved = { base: process.env.RAZORPAY_API_BASE, vercel: process.env.VERCEL_ENV };
  const urls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ id: "x_1", amount: 100, currency: "INR", status: "processed" }), { status: 200 });
  }) as typeof fetch;
  try {
    process.env.RAZORPAY_API_BASE = "http://127.0.0.1:4346";
    delete process.env.VERCEL_ENV;
    await createOrder({ amountMinor: 100, currency: "INR", receipt: "r1" });
    await createRefund({ paymentId: "pay_1", amountMinor: 100, idempotencyKey: "stub-k1" });
    process.env.VERCEL_ENV = "production"; // a mis-set base on the live site is ignored
    await createOrder({ amountMinor: 100, currency: "INR", receipt: "r2" });
    await createRefund({ paymentId: "pay_2", amountMinor: 100, idempotencyKey: "stub-k2" });
  } finally {
    if (saved.base === undefined) delete process.env.RAZORPAY_API_BASE; else process.env.RAZORPAY_API_BASE = saved.base;
    if (saved.vercel === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = saved.vercel;
  }
  assert.deepEqual(urls.map((u) => new URL(u).origin), ["http://127.0.0.1:4346", "http://127.0.0.1:4346", "https://api.razorpay.com", "https://api.razorpay.com"]);
});
