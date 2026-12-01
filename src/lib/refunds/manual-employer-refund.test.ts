import assert from "node:assert/strict";
import test from "node:test";

import { orderRefunds, planManualRefund, planRefundRecord } from "../refund-accounting.ts";
import { recordManualEmployerRefund, type ManualRefundInput } from "./employer-refund.ts";

/**
 * Manual employer refunds (owner, 1 Dec 2026): partial allowed, capped at what is left on the order, in the order's
 * currency, reference + date + reason required, audited, no credit note. Stored on raw.refunds[] like a gateway
 * refund so every existing total (orderRefunds) counts it.
 */

const paidOrder = (amountMinor = 2_900_000, currency = "INR", raw: Record<string, unknown> = { notes: { proposalIds: ["h1"] } }) => ({ status: "paid", amountMinor, currency, raw });
const input = (over: Partial<ManualRefundInput> = {}): ManualRefundInput => ({
  orderRowId: "o1",
  amountMinor: 1_000_000,
  currency: "INR",
  referenceId: "UTR123",
  refundedOn: "2026-11-30",
  reason: "Intern left in week 2",
  actorId: "admin-1",
  key: "k-1",
  ...over,
});

test("a partial manual refund is stored on the order's refund list and counted by the existing totals", () => {
  const plan = planManualRefund(paidOrder(), input());
  assert.equal(plan.kind, "recorded");
  if (plan.kind !== "recorded") return;
  const view = orderRefunds({ ...paidOrder(), raw: plan.raw });
  assert.equal(view.refundedMinor, 1_000_000);
  assert.equal(view.status, "partially_refunded");
  const e = view.refunds[0];
  assert.equal(e.source, "manual");
  assert.equal(e.reference, "UTR123");
  assert.equal(e.reason, "Intern left in week 2");
  assert.equal(e.actorId, "admin-1");
  assert.equal(e.at, "2026-11-30");
  assert.equal(e.creditNote, null, "no credit note");
});

test("the cap is what is left: paid minus refunds so far, gateway refunds included", () => {
  const first = planManualRefund(paidOrder(), input({ amountMinor: 2_000_000 }));
  assert.equal(first.kind, "recorded");
  if (first.kind !== "recorded") return;
  const order = paidOrder(2_900_000, "INR", first.raw);
  assert.equal(planManualRefund(order, input({ key: "k-2", amountMinor: 900_001 })).kind, "over_refundable");
  const exact = planManualRefund(order, input({ key: "k-2", amountMinor: 900_000 }));
  assert.equal(exact.kind, "recorded");
  if (exact.kind !== "recorded") return;
  assert.equal(orderRefunds({ ...order, raw: exact.raw }).status, "refunded");
});

test("a refund in another currency than the order is refused", () => {
  assert.equal(planManualRefund(paidOrder(50_000, "USD"), input({ currency: "INR", amountMinor: 100 })).kind, "wrong_currency");
  assert.equal(planManualRefund(paidOrder(50_000, "USD"), input({ currency: "USD", amountMinor: 100 })).kind, "recorded");
});

test("zero, negative, fractional amounts, a missing reference or reason, and a future or bad date are refused", () => {
  for (const bad of [
    { amountMinor: 0 },
    { amountMinor: -5 },
    { amountMinor: 10.5 },
    { referenceId: "  " },
    { reason: "" },
    { refundedOn: "2099-01-01" },
    { refundedOn: "30/11/2026" },
  ]) {
    assert.equal(planManualRefund(paidOrder(), input(bad)).kind, "invalid", JSON.stringify(bad));
  }
});

test("an unpaid order cannot be refunded", () => {
  assert.equal(planManualRefund({ ...paidOrder(), status: "created" }, input()).kind, "not_paid");
});

test("the same submit twice (same key) records once", () => {
  const first = planManualRefund(paidOrder(), input());
  assert.equal(first.kind, "recorded");
  if (first.kind !== "recorded") return;
  assert.equal(planManualRefund(paidOrder(2_900_000, "INR", first.raw), input()).kind, "duplicate");
});

test("a later gateway refund keeps the manual entry's reason, reference and actor", () => {
  const first = planManualRefund(paidOrder(), input());
  if (first.kind !== "recorded") throw new Error("not recorded");
  const next = planRefundRecord(paidOrder(2_900_000, "INR", first.raw), { id: "rfnd_9", amount: 100_000, status: "processed" });
  if (next.kind !== "recorded") throw new Error("gateway refund not recorded");
  const manual = orderRefunds({ ...paidOrder(), raw: next.raw }).refunds.find((r) => r.source === "manual");
  assert.equal(manual?.reason, "Intern left in week 2");
  assert.equal(manual?.reference, "UTR123");
});

/* ── The DB step: row lock, cap re-read under it, one audit row ───────── */

type Row = { id: string; employer_id: string; status: string; amount_minor: number; currency: string; raw: Record<string, unknown> };
function fakeClient(rows: Record<string, Row>) {
  const audits: { adminId: unknown; action: unknown; meta: Record<string, unknown> }[] = [];
  const log: string[] = [];
  return {
    audits,
    log,
    rows,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      log.push(q.split(" ")[0]);
      if (q.startsWith("SELECT")) {
        assert.match(q, /FOR UPDATE/, "the order row is locked before the cap is checked");
        const r = rows[String(params[0])];
        return { rows: r ? [r] : [] };
      }
      if (q.startsWith("UPDATE")) {
        rows[String(params[0])].raw = JSON.parse(String(params[1]));
        return { rows: [] };
      }
      if (q.startsWith("INSERT")) {
        assert.match(q, /admin_audit_log/);
        audits.push({ adminId: params[0], action: params[1], meta: JSON.parse(String(params[4])) });
        return { rows: [] };
      }
      throw new Error(`unexpected ${q}`);
    },
  };
}
const dbRows = (): Record<string, Row> => ({ o1: { id: "o1", employer_id: "e1", status: "paid", amount_minor: 2_900_000, currency: "INR", raw: { notes: { proposalIds: ["h1"] } } } });

test("recording locks the order, writes the refund and one audit row with actor, reference, reason and the amounts", async () => {
  const c = fakeClient(dbRows());
  const out = await recordManualEmployerRefund(c, input());
  assert.equal(out.kind, "recorded");
  assert.equal(c.audits.length, 1);
  assert.equal(c.audits[0].adminId, "admin-1");
  assert.equal(c.audits[0].action, "refund.employer_manual");
  assert.deepEqual(c.audits[0].meta, {
    orderRowId: "o1",
    employerId: "e1",
    amountMinor: 1_000_000,
    currency: "INR",
    referenceId: "UTR123",
    refundedOn: "2026-11-30",
    reason: "Intern left in week 2",
    refundedAfterMinor: 1_000_000,
    paidMinor: 2_900_000,
    creditNote: null,
  });
});

test("two submits in a row (double click, different keys) cannot refund more than was paid", async () => {
  const c = fakeClient(dbRows());
  assert.equal((await recordManualEmployerRefund(c, input({ key: "a", amountMinor: 2_000_000 }))).kind, "recorded");
  assert.equal((await recordManualEmployerRefund(c, input({ key: "b", amountMinor: 2_000_000 }))).kind, "over_refundable");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 2_900_000, currency: "INR", raw: c.rows.o1.raw }).refundedMinor, 2_000_000);
  assert.equal(c.audits.length, 1);
});

test("a replay of the same key writes nothing and says duplicate", async () => {
  const c = fakeClient(dbRows());
  await recordManualEmployerRefund(c, input());
  const again = await recordManualEmployerRefund(c, input());
  assert.equal(again.kind, "duplicate");
  assert.equal(c.log.filter((x) => x === "UPDATE").length, 1);
});

test("an unknown order is not found", async () => {
  assert.equal((await recordManualEmployerRefund(fakeClient(dbRows()), input({ orderRowId: "nope" }))).kind, "not_found");
});
