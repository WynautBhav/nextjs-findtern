import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { orderRefunds } from "../refund-accounting.ts";

/**
 * Manual employer refunds and timesheet-surplus decisions, traced through the REAL route handlers with the in-memory
 * fakes (admin/test-support). Proves the server, not the form: a caller without transactions:write is refused, a
 * non-admin is refused, bad input is refused, the cap holds on a second click, and nothing is written when refused.
 */
type Res = { status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Route = { POST: (r: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Res> };

register("../admin/test-support/route-hooks.mjs", import.meta.url);
const fakes = (await import("../admin/test-support/route-fakes.mjs")) as unknown as { reset: () => void };
const refundRoute = (await import("../../app/api/admin/orders/[orderId]/refund/route.ts")) as unknown as Route;
const creditRoute = (await import("../../app/api/admin/billing/credits/[id]/route.ts")) as unknown as Route;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const F = () => (globalThis as any).__fake;
const WRITER = { ok: true, session: { uid: "admin-1", role: "admin", permissions: ["transactions:write"] } };
const READER = { ok: true, session: { uid: "admin-2", role: "admin", permissions: ["transactions:read"] } };
const NOT_ADMIN = { ok: false, response: { status: 403, body: { error: "Forbidden" } } };

/** A one-order employer_payments fake, enough for the refund step's SQL (lock, update, audit). */
function pgWith(order: { id: string; status: string; amount_minor: number; currency: string; raw: Record<string, unknown> }) {
  const writes: string[] = [];
  return {
    order,
    writes,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.startsWith("SELECT")) return { rows: params[0] === order.id ? [{ employer_id: "e1", ...order }] : [] };
      if (q.startsWith("UPDATE")) {
        writes.push("UPDATE");
        order.raw = JSON.parse(String(params[1]));
        return { rows: [] };
      }
      if (q.startsWith("INSERT")) {
        writes.push("AUDIT");
        return { rows: [] };
      }
      throw new Error(`unexpected ${q}`);
    },
  };
}

const body = (over: Record<string, unknown> = {}) => ({ amountMinor: 1_000_000, currency: "INR", referenceId: "UTR123", refundedOn: "2026-11-30", reason: "Intern left early", idempotencyKey: "key-aaaaaaaa", issueCreditNote: false, ...over }); // the credit note step has its own real-SQL test (credit-notes/credit-notes.db.test.ts)
const post = (b: unknown) => refundRoute.POST(new Request("https://example.test/api/admin/orders/order_1/refund", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ orderId: "order_1" }) });

function setup(guard: unknown) {
  fakes.reset();
  F().guard = guard;
  F().queue = [[{ id: "o1" }]]; // the orderId -> row lookup
  F().pg = pgWith({ id: "o1", status: "paid", amount_minor: 2_900_000, currency: "INR", raw: { notes: { proposalIds: ["h1"] } } });
}

test("an admin without transactions:write cannot record a refund, and nothing is written", async () => {
  setup(READER);
  const res = await post(body());
  assert.equal(res.status, 403);
  assert.deepEqual(F().pg.writes, []);
});

test("a non-admin (the guard refuses) cannot record a refund", async () => {
  setup(NOT_ADMIN);
  assert.equal((await post(body())).status, 403);
  assert.deepEqual(F().pg.writes, []);
});

test("bad input is refused before any write: negative, zero, fractional, no reference, no reason, bad date, bad key", async () => {
  for (const bad of [{ amountMinor: -100 }, { amountMinor: 0 }, { amountMinor: 10.5 }, { referenceId: "" }, { reason: "" }, { refundedOn: "30-11-2026" }, { idempotencyKey: "x" }, { currency: "EUR" }]) {
    setup(WRITER);
    const res = await post(body(bad));
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.deepEqual(F().pg.writes, [], JSON.stringify(bad));
  }
});

test("a partial refund is recorded once; the second click over the cap is refused with what is left", async () => {
  setup(WRITER);
  const ok = await post(body({ amountMinor: 2_000_000 }));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  F().queue = [[{ id: "o1" }]];
  const over = await post(body({ amountMinor: 2_000_000, idempotencyKey: "key-bbbbbbbb" }));
  assert.equal(over.status, 409);
  assert.equal(over.body.leftMinor, 900_000);
  assert.equal(orderRefunds({ status: "paid", amountMinor: 2_900_000, currency: "INR", raw: F().pg.order.raw }).refundedMinor, 2_000_000);
});

test("the same form submitted twice (same key) records once", async () => {
  setup(WRITER);
  assert.equal((await post(body())).status, 200);
  F().queue = [[{ id: "o1" }]];
  assert.equal((await post(body())).status, 409);
  assert.equal(F().pg.writes.filter((w: string) => w === "UPDATE").length, 1);
});

test("a refund in a currency other than the order's is refused", async () => {
  setup(WRITER);
  assert.equal((await post(body({ currency: "USD" }))).status, 400);
  assert.deepEqual(F().pg.writes, []);
});

test("an unknown order is 404", async () => {
  setup(WRITER);
  F().queue = [[]];
  assert.equal((await post(body())).status, 404);
});

const decide = (b: unknown) => creditRoute.POST(new Request("https://example.test/api/admin/billing/credits/c1", { method: "POST", body: JSON.stringify(b) }), { params: Promise.resolve({ id: "c1" }) });

test("deciding a timesheet surplus needs transactions:write; a non-admin and bad actions are refused", async () => {
  fakes.reset();
  F().guard = READER;
  F().pg = { query: async () => { throw new Error("must not reach the database"); } };
  assert.equal((await decide({ action: "rollover" })).status, 403);
  F().guard = NOT_ADMIN;
  assert.equal((await decide({ action: "rollover" })).status, 403);
  F().guard = WRITER;
  assert.equal((await decide({ action: "approve" })).status, 400);
  assert.equal((await decide({ action: "dismiss", reason: "" })).status, 400);
  assert.equal((await decide({ action: "refund", refundedOn: "2026-11-30" })).status, 400);
});

// ── Extra payments (4 Dec 2026): a second payment, or one refused for its amount, returned from the Refunds tab ──
function setupExtra(guard: unknown) {
  fakes.reset();
  F().guard = guard;
  F().queue = [[{ id: "o1" }]];
  F().pg = pgWith({ id: "o1", status: "paid", amount_minor: 2_900_000, currency: "INR", raw: { duplicatePayments: [{ paymentId: "pay_dup", amountMinor: 2_900_000, currency: "INR" }] } });
}

test("returning an extra payment needs transactions:write; a reader and a non-admin are refused and nothing is written", async () => {
  for (const g of [READER, NOT_ADMIN]) {
    setupExtra(g);
    assert.equal((await post(body({ extraPaymentId: "pay_dup" }))).status, 403);
    assert.deepEqual(F().pg.writes, []);
  }
});

test("mass assignment: a field the form does not send (actor, status, raw, the order's own amount) is refused", async () => {
  for (const extra of [{ actorId: "someone-else" }, { status: "refunded" }, { raw: { refunds: [] } }, { paidMinor: 1 }]) {
    setupExtra(WRITER);
    const res = await post(body({ extraPaymentId: "pay_dup", ...extra }));
    assert.equal(res.status, 400, JSON.stringify(extra));
    assert.deepEqual(F().pg.writes, []);
  }
});

test("a payment id that is not an extra payment on this order (the order's own, another order's, injection-shaped) is refused", async () => {
  for (const [id, status] of [["pay_other_order", 404], ["pay_1", 404], ["x' OR '1'='1", 400], ["a".repeat(65), 400]] as const) {
    setupExtra(WRITER);
    const res = await post(body({ extraPaymentId: id }));
    assert.equal(res.status, status, id);
    assert.deepEqual(F().pg.writes, [], id);
  }
});

test("an extra payment is returned once, capped at what came in, and the order's own refunds do not move", async () => {
  setupExtra(WRITER);
  const ok = await post(body({ extraPaymentId: "pay_dup", amountMinor: 2_900_000, idempotencyKey: "key-extra-1" }));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.leftMinor, 0);
  F().queue = [[{ id: "o1" }]];
  const again = await post(body({ extraPaymentId: "pay_dup", amountMinor: 1, idempotencyKey: "key-extra-2" }));
  assert.equal(again.status, 409);
  assert.equal(orderRefunds({ status: "paid", amountMinor: 2_900_000, currency: "INR", raw: F().pg.order.raw }).refundedMinor, 0);
});

test("an extra payment never gets a GST credit note, even when the form asks for one; the same key twice records once", async () => {
  setupExtra(WRITER);
  const ok = await post(body({ extraPaymentId: "pay_dup", amountMinor: 1_000_000, idempotencyKey: "key-extra-cn", issueCreditNote: true }));
  assert.equal(ok.status, 200);
  assert.deepEqual(F().pg.writes, ["UPDATE", "AUDIT"], "the refund and its audit row only: no credit-note step ran");
  const entry = F().pg.order.raw.extraRefunds[0];
  assert.equal(entry.creditNote, undefined);
  assert.equal(F().pg.order.raw.refunds, undefined);
  F().queue = [[{ id: "o1" }]];
  const again = await post(body({ extraPaymentId: "pay_dup", amountMinor: 1_000_000, idempotencyKey: "key-extra-cn", issueCreditNote: true }));
  assert.equal(again.status, 409);
  assert.equal(F().pg.order.raw.extraRefunds.length, 1);
});
