import assert from "node:assert/strict";
import test from "node:test";

import { extraRefundsOf, orderRefunds, planManualExtraRefund } from "../refund-accounting.ts";
import { recordEmployerRefund, recordManualExtraRefund } from "./employer-refund.ts";

/**
 * A second payment for a paid order, or one refused for its amount, is refunded by Razorpay under that payment's own id.
 * Before 4 Dec 2026 the webhook matched only the order's payment_id, so such a refund was dropped. These pin the fix.
 */
type Row = { id: string; employer_id: string; payment_id: string; status: string; amount_minor: number; currency: string; raw: Record<string, unknown> };
function fake(rows: Row[]) {
  const audits: { action: unknown; meta: Record<string, unknown> }[] = [];
  return {
    audits,
    rows,
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();
      if (q.startsWith("SELECT")) {
        assert.match(q, /FOR UPDATE/, "the order row is locked first");
        if (q.includes("duplicatePayments")) {
          const want = (JSON.parse(String(params[0])) as { paymentId: string }[])[0].paymentId;
          const r = rows.find((x) => [...((x.raw.duplicatePayments as { paymentId: string }[]) ?? []), ...((x.raw.amountMismatches as { paymentId: string }[]) ?? [])].some((e) => e.paymentId === want));
          return { rows: r ? [r] : [] };
        }
        if (q.includes("WHERE id =")) return { rows: rows.filter((x) => x.id === params[0]) };
        return { rows: rows.filter((x) => x.payment_id === params[0]) };
      }
      if (q.startsWith("UPDATE")) {
        rows.find((x) => x.id === params[0])!.raw = JSON.parse(String(params[1]));
        return { rows: [] };
      }
      if (q.startsWith("INSERT")) {
        audits.push({ action: params[1], meta: JSON.parse(String(params[4])) });
        return { rows: [] };
      }
      throw new Error(`unexpected ${q}`);
    },
  };
}
const paidWithDuplicate = (): Row => ({ id: "o1", employer_id: "e1", payment_id: "pay_first", status: "paid", amount_minor: 1_000_000, currency: "INR", raw: { duplicatePayments: [{ paymentId: "pay_second", amountMinor: 1_000_000, currency: "INR" }] } });
const refusedUsd = (): Row => ({ id: "o2", employer_id: "e2", payment_id: "", status: "created", amount_minor: 1_000_000, currency: "INR", raw: { amountMismatches: [{ paymentId: "pay_usd", reason: "currency_mismatch", paidMinor: 12_000, paidCurrency: "USD" }] } });
const ev = (payment_id: string, amount: number, id = "rfnd_x") => ({ id, payment_id, amount, status: "processed", created_at: 1_790_000_000 });

test("a gateway refund of a duplicate payment is recorded on the order's extra list, not on its own refunds", async () => {
  const c = fake([paidWithDuplicate()]);
  assert.equal(await recordEmployerRefund(c, ev("pay_second", 1_000_000)), "recorded");
  const raw = c.rows[0].raw;
  assert.equal(extraRefundsOf(raw)[0].amountMinor, 1_000_000);
  assert.equal(orderRefunds({ status: "paid", amountMinor: 1_000_000, currency: "INR", raw }).refundedMinor, 0, "the order's own money (revenue) is untouched");
  assert.equal(c.audits[0].action, "refund.employer_extra_recorded");
});

test("a replayed event counts once, and a refund over the extra payment is refused", async () => {
  const c = fake([paidWithDuplicate()]);
  await recordEmployerRefund(c, ev("pay_second", 400_000, "r1"));
  assert.equal(await recordEmployerRefund(c, ev("pay_second", 400_000, "r1")), "duplicate");
  assert.equal(await recordEmployerRefund(c, ev("pay_second", 700_000, "r2")), "over_paid");
  assert.equal(extraRefundsOf(c.rows[0].raw).reduce((s, e) => s + e.amountMinor, 0), 400_000);
  assert.equal(c.audits.length, 1);
});

test("a refund of the order's own payment still goes on the order's refunds", async () => {
  const c = fake([paidWithDuplicate()]);
  assert.equal(await recordEmployerRefund(c, ev("pay_first", 300_000)), "recorded");
  assert.equal(orderRefunds({ status: "paid", amountMinor: 1_000_000, currency: "INR", raw: c.rows[0].raw }).refundedMinor, 300_000);
  assert.deepEqual(extraRefundsOf(c.rows[0].raw), []);
});

test("an unknown payment id is still not an employer refund", async () => {
  const c = fake([paidWithDuplicate()]);
  assert.equal(await recordEmployerRefund(c, ev("pay_nobody", 100)), "not_employer");
});

test("a refused dollar payment on an unsettled rupee order is returned in dollars, by hand, capped at what came in", async () => {
  const c = fake([refusedUsd()]);
  const base = { orderRowId: "o2", paymentId: "pay_usd", currency: "USD", referenceId: "SWIFT1", refundedOn: "2026-12-01", reason: "Paid in USD by mistake", actorId: "admin-1" };
  assert.equal((await recordManualExtraRefund(c, { ...base, amountMinor: 12_000, currency: "INR", key: "k-aaaaaaaa1" })).kind, "wrong_currency");
  assert.equal((await recordManualExtraRefund(c, { ...base, amountMinor: 12_001, key: "k-aaaaaaaa2" })).kind, "over_refundable");
  assert.equal((await recordManualExtraRefund(c, { ...base, amountMinor: 12_000, key: "k-aaaaaaaa3" })).kind, "recorded");
  assert.equal((await recordManualExtraRefund(c, { ...base, amountMinor: 12_000, key: "k-aaaaaaaa3" })).kind, "duplicate", "the same form twice records once");
  assert.equal((await recordManualExtraRefund(c, { ...base, amountMinor: 1, key: "k-aaaaaaaa4" })).kind, "over_refundable", "nothing left");
  assert.equal(c.audits.length, 1);
  assert.equal(c.audits[0].action, "refund.employer_extra_manual");
});

test("a manual extra refund needs a known extra payment, a reference, a reason and a date not in the future", () => {
  const order = { currency: "INR", raw: paidWithDuplicate().raw };
  const r = { amountMinor: 100, currency: "INR", referenceId: "UTR", refundedOn: "2026-12-01", reason: "Paid twice", actorId: "a", key: "k1", paymentId: "pay_second" };
  assert.equal(planManualExtraRefund(order, r, "2026-12-04").kind, "recorded");
  assert.equal(planManualExtraRefund(order, { ...r, paymentId: "pay_first" }, "2026-12-04").kind, "not_extra", "the order's own payment is not an extra one");
  assert.equal(planManualExtraRefund(order, { ...r, refundedOn: "2026-12-05" }, "2026-12-04").kind, "invalid");
  assert.equal(planManualExtraRefund(order, { ...r, referenceId: " " }, "2026-12-04").kind, "invalid");
  assert.equal(planManualExtraRefund(order, { ...r, amountMinor: 0 }, "2026-12-04").kind, "invalid");
});
