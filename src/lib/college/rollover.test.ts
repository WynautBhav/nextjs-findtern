import assert from "node:assert/strict";
import test from "node:test";

import type { PgClient } from "../db/pg-tx.ts";
import { rolloverCredit, rolloverProblem } from "./rollover.ts";
import { recordRolloverUse, rolloverApplied, rollOver } from "./rollover-db.ts";

test("a rollover must be a whole positive amount no bigger than the balance", () => {
  const ok = { balanceMinor: 300_000, openRequestMinor: null };
  assert.equal(rolloverProblem({ ...ok, amountMinor: 100_000 }), null);
  assert.equal(rolloverProblem({ ...ok, amountMinor: 300_000 }), null, "the whole balance may be rolled");
  assert.match(rolloverProblem({ ...ok, amountMinor: 300_001 }) ?? "", /more than the balance/);
  assert.match(rolloverProblem({ ...ok, amountMinor: 0 }) ?? "", /above zero/);
  assert.match(rolloverProblem({ ...ok, amountMinor: -500 }) ?? "", /above zero/);
  assert.match(rolloverProblem({ ...ok, amountMinor: 10.5 }) ?? "", /valid amount/);
  assert.match(rolloverProblem({ ...ok, amountMinor: "100" }) ?? "", /valid amount/);
  assert.match(rolloverProblem({ ...ok, amountMinor: Number.NaN }) ?? "", /valid amount/);
});

test("a rollover is blocked while a withdrawal is open, whatever the amount", () => {
  assert.match(rolloverProblem({ amountMinor: 100, balanceMinor: 300_000, openRequestMinor: 150_000 }) ?? "", /withdrawal is waiting/);
});

test("credit for an order is what is rolled and not yet used, never more than the order", () => {
  assert.deepEqual(rolloverCredit({ rolledMinor: 300_000, usedMinor: 0, orderAmountMinor: 944_000 }), { availableMinor: 300_000, appliedMinor: 300_000 });
  // The credit is bigger than the order: only the order's amount is used, the rest carries forward.
  assert.deepEqual(rolloverCredit({ rolledMinor: 300_000, usedMinor: 0, orderAmountMinor: 100_000 }), { availableMinor: 300_000, appliedMinor: 100_000 });
  // Already used credit is not offered again.
  assert.deepEqual(rolloverCredit({ rolledMinor: 300_000, usedMinor: 300_000, orderAmountMinor: 100_000 }), { availableMinor: 0, appliedMinor: 0 });
  assert.deepEqual(rolloverCredit({ rolledMinor: 300_000, usedMinor: 100_000, orderAmountMinor: 944_000 }), { availableMinor: 200_000, appliedMinor: 200_000 });
  // Never negative, even on bad data.
  assert.deepEqual(rolloverCredit({ rolledMinor: 0, usedMinor: 50, orderAmountMinor: 100 }), { availableMinor: 0, appliedMinor: 0 });
});

/** A wallet that answers the queries rollover-db.ts makes. */
function fakeWallet(s: { balance: number; rolled: number; used: number; open?: number | null }) {
  const log: { sql: string; params: unknown[] }[] = [];
  const client = {
    async query(sql: string, params: unknown[] = []) {
      log.push({ sql, params });
      const r = (rows: Record<string, unknown>[] = [], rowCount = rows.length) => ({ rows, rowCount });
      if (sql.includes("pg_advisory_xact_lock")) return r([{}]);
      if (sql.includes("FROM college_payouts")) return r(s.open ? [{ amount_minor: s.open }] : []);
      if (sql.includes("FROM college_wallet_entries") && sql.includes("kind = 'rollover'")) return r([{ n: s.rolled }]);
      if (sql.includes("FROM college_wallet_entries")) return r([{ n: s.balance }]);
      if (sql.includes("FROM college_rollover_uses")) return r([{ n: s.used }]);
      if (sql.startsWith("INSERT INTO college_wallet_entries")) return r([{ id: "w1" }]);
      if (sql.startsWith("INSERT INTO college_rollover_uses")) return r([{ id: "u1" }]);
      return r([], 1);
    },
  };
  return { client: client as unknown as PgClient, log };
}

test("rolling over writes one negative 'rollover' wallet entry under the wallet lock", async () => {
  const { client, log } = fakeWallet({ balance: 300_000, rolled: 0, used: 0 });
  const out = await rollOver(client, { collegeId: "c1", amountMinor: 120_000, adminId: "a1" });
  assert.equal(out.ok, true);
  assert.ok(log[0].sql.includes("pg_advisory_xact_lock") && log[0].params[0] === "college-wallet:c1", "shares the lock the withdraw and pay routes take");
  const ins = log.find((l) => l.sql.startsWith("INSERT INTO college_wallet_entries"));
  assert.ok(ins, "wrote the entry");
  assert.ok(ins.params.includes(-120_000), "a debit");
  assert.ok(ins.sql.includes("'rollover'"));
});

test("rolling over is refused (409) and writes nothing while a withdrawal is open, or above the balance", async () => {
  for (const [s, re] of [
    [{ balance: 300_000, rolled: 0, used: 0, open: 100_000 }, /withdrawal is waiting/],
    [{ balance: 50_000, rolled: 0, used: 0 }, /more than the balance/],
  ] as const) {
    const { client, log } = fakeWallet(s);
    const out = await rollOver(client, { collegeId: "c1", amountMinor: 120_000, adminId: "a1" });
    assert.equal(out.ok, false);
    assert.ok(!out.ok && re.test(out.error) && out.status === 409);
    assert.ok(!log.some((l) => l.sql.startsWith("INSERT")));
  }
});

test("an order takes the rolled credit once: the applied amount is capped at the order and recorded against it", async () => {
  const w = fakeWallet({ balance: 0, rolled: 300_000, used: 0 });
  assert.equal(await rolloverApplied(w.client, { collegeId: "c1", orderAmountMinor: 100_000 }), 100_000);
  assert.ok(w.log[0].params[0] === "college-wallet:c1");
  await recordRolloverUse(w.client, { collegeId: "c1", orderId: "o1", amountMinor: 100_000, adminId: "a1" });
  assert.ok(w.log.some((l) => l.sql.startsWith("INSERT INTO college_rollover_uses") && l.params.includes("o1") && l.params.includes(100_000)));
  // Once 300,000 is used up nothing is offered to the next order.
  const spent = fakeWallet({ balance: 0, rolled: 300_000, used: 300_000 });
  assert.equal(await rolloverApplied(spent.client, { collegeId: "c1", orderAmountMinor: 100_000 }), 0);
  assert.equal(await rolloverApplied(spent.client, { collegeId: "c1", orderAmountMinor: 0 }), 0);
});
