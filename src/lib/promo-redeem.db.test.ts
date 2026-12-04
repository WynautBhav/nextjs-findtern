import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

/**
 * Employer promo codes with a product (drizzle/0068), REAL quote and REAL redemption SQL against a REAL Postgres: who may use a
 * code, the product match, expiry, inactive, case/space variants, and the last-use race (two employers at once -> one wins).
 * Skipped unless PROMO_TEST_DATABASE_URL points at a database on 127.0.0.1 that has all migrations applied. The test makes a
 * throwaway schema (copies of the promo and payment tables, no foreign keys), points the app's pool at it first, and drops it
 * at the end: nothing in `public` is read or written for these tables.
 */
const URL_ = process.env.PROMO_TEST_DATABASE_URL ?? "";
const host = (() => {
  try {
    return new URL(URL_).hostname;
  } catch {
    return "";
  }
})();
const enabled = URL_ !== "" && host === "127.0.0.1";
if (URL_ !== "" && !enabled) throw new Error("PROMO_TEST_DATABASE_URL must be on 127.0.0.1");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Refused extends Error {}

test("employer promo redemption, real SQL", { skip: !enabled && "set PROMO_TEST_DATABASE_URL (local Postgres on 127.0.0.1)" }, async (t) => {
  process.env.DATABASE_URL = URL_;
  register("./credit-notes/test-support/hooks.mjs", import.meta.url);
  const pg = (await import("pg")).default;
  const { getDb, schema } = (await import("./db/index.ts")) as typeof import("./db/index.ts");
  const { quotePromo, recordPromoUse, promoHoldRefusal } = (await import("./promo.ts")) as typeof import("./promo.ts");

  const scratch = `promo_test_${Date.now()}`;
  assert.match(scratch, /^[a-z0-9_]+$/);
  const admin = new pg.Client({ connectionString: URL_ });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${scratch}`);
  for (const table of ["promo_codes", "promo_code_usages", "promo_code_employers", "employer_payments", "intern_payments"]) {
    await admin.query(`CREATE TABLE ${scratch}.${table} (LIKE public.${table} INCLUDING ALL)`);
  }
  // The app's pool, pointed at the scratch schema before its first query. Every connection it opens sets the path.
  const db = getDb();
  db.$client.on("connect", (c: { query: (q: string) => void }) => c.query(`SET search_path TO ${scratch}`));

  const tag = Math.random().toString(36).slice(2, 8).toUpperCase();
  let n = 0;
  const mk = async (over: Partial<typeof schema.promoCodes.$inferInsert> = {}, employers: string[] = []) => {
    const [row] = await db
      .insert(schema.promoCodes)
      .values({ code: `P${tag}${++n}`, discountType: "percentage", discountValue: 10, maxUsages: 5, appliesTo: "employer", product: "hiring_fee", ...over })
      .returning();
    if (employers.length) await db.insert(schema.promoCodeEmployers).values(employers.map((employerId) => ({ promoCodeId: row.id, employerId })));
    return row;
  };
  const quote = (code: string, subjectId: string, productMinor: Record<string, number> = { hiring_fee: 50_000, stipend: 400_000 }) =>
    quotePromo({ code, subjectId, orderMinor: 450_000, currency: "INR", audience: "employer", undiscountableMinor: 50_000, productMinor });
  const usedCount = async (id: string) => (await db.select({ u: schema.promoCodes.usedCount }).from(schema.promoCodes).where((await import("drizzle-orm")).eq(schema.promoCodes.id, id)))[0].u;
  const usageRows = async (id: string) => Number((await admin.query(`SELECT count(*) AS n FROM ${scratch}.promo_code_usages WHERE promo_code_id = $1`, [id])).rows[0].n);
  /** One settlement: record the use on a transaction and, like payments.ts, throw (roll back) when the cap is gone. */
  const redeem = (code: string, employerId: string, orderId: string, hold = 60) =>
    db.transaction(async (tx) => {
      const use = await recordPromoUse({ code, subjectId: employerId, orderId, discountMinor: 5_000, enforceCap: true, productOnly: true }, tx);
      await sleep(hold); // keep the transaction open so the others really overlap with it
      if (use.capped) throw new Refused("Promo code exhausted");
    });
  const outcomes = (rs: PromiseSettledResult<unknown>[]) => ({
    ok: rs.filter((r) => r.status === "fulfilled").length,
    refused: rs.filter((r) => r.status === "rejected" && r.reason instanceof Refused).length,
  });

  try {
    await t.test("open code: any employer, discount is on the hiring fee only", async () => {
      const p = await mk();
      const q = await quote(p.code, "emp-any");
      assert.ok(q.ok);
      assert.equal(q.discountMinor, 5_000); // 10% of the 50,000 fee, not of the 450,000 order
      assert.equal(q.payableMinor, 445_000);
    });

    await t.test("limited code: only the picked employers, everyone else gets the invalid-code answer", async () => {
      const p = await mk({}, ["emp-a", "emp-b", "emp-c"]);
      for (const e of ["emp-a", "emp-b", "emp-c"]) assert.ok((await quote(p.code, e)).ok, e);
      for (const e of ["emp-z", "emp-ab"]) {
        const q = await quote(p.code, e);
        assert.ok(!q.ok);
        assert.equal(q.error, "Invalid promo code", "a guess learns nothing: same answer as no such code");
      }
    });

    await t.test("product: a code applies only to its own product, and the % is taken from that amount", async () => {
      const stipend = await mk({ product: "stipend", discountValue: 20 });
      const ok = await quote(stipend.code, "e1");
      assert.ok(ok.ok);
      assert.equal(ok.discountMinor, 80_000); // 20% of the 400,000 stipend
      const noStipend = await quote(stipend.code, "e1", { hiring_fee: 50_000, stipend: 0 });
      assert.ok(!noStipend.ok);
      assert.equal(noStipend.error, "This code is for Stipend.");
      const pro = await mk({ product: "pro", appliesTo: "employer" });
      const wrong = await quote(pro.code, "e1");
      assert.ok(!wrong.ok);
      assert.equal(wrong.error, "This code is for Findtern Pro.");
      const intern = await quotePromo({ code: pro.code, subjectId: "i1", orderMinor: 1000, currency: "INR", audience: "intern" });
      assert.ok(!intern.ok);
    });

    await t.test("expired is refused only after the end of the expiry IST day; inactive and used-up are refused", async () => {
      const day = new Date(Date.now() - 24 * 3_600_000); // yesterday, same instant of day
      const old = await mk({ validUntil: new Date(day.getTime() - 3 * 24 * 3_600_000) });
      const gone = await quote(old.code, "e1");
      assert.ok(!gone.ok);
      assert.equal(gone.error, "Promo code expired");
      // expires "now" in stored terms, but the IST day is not over yet unless we are in its last moments
      const istEnd = (await import("./promo-rules.ts")).istDayEnd(new Date());
      if (istEnd.getTime() - Date.now() > 5_000) assert.ok((await quote((await mk({ validUntil: new Date(Date.now() - 1_000) })).code, "e1")).ok);
      const off = await mk({ isActive: false });
      const q = await quote(off.code, "e1");
      assert.ok(!q.ok);
      assert.equal(q.error, "Invalid promo code");
      const full = await mk({ maxUsages: 2, usedCount: 2 });
      assert.ok(!(await quote(full.code, "e1")).ok);
      const zero = await mk({ maxUsages: 0 });
      assert.ok(!(await quote(zero.code, "e1")).ok);
    });

    await t.test("the code is found trimmed and in any case, and the DB refuses a second code that differs only that way", async () => {
      const p = await mk({ code: `Save${tag}` });
      for (const typed of [`SAVE${tag}`, `save${tag}`, `  sAvE${tag} `, `\tSave${tag}\n`]) {
        const q = await quote(typed, "e1");
        assert.ok(q.ok, JSON.stringify(typed));
        assert.equal(q.promo.id, p.id);
      }
      await assert.rejects(mk({ code: ` save${tag}` }), (e: unknown) => (e as { cause?: { code?: string } }).cause?.code === "23505");
    });

    await t.test("last use, two employers at once: exactly one succeeds, used count 1", async () => {
      const p = await mk({ maxUsages: 1 });
      const rs = await Promise.allSettled([redeem(p.code, "emp-1", "ord-1"), redeem(p.code, "emp-2", "ord-2")]);
      assert.deepEqual(outcomes(rs), { ok: 1, refused: 1 });
      assert.equal(await usedCount(p.id), 1);
      assert.equal(await usageRows(p.id), 1); // the loser's usage row rolled back with its transaction
    });

    await t.test("6 employers at once for 3 uses: exactly 3 win (repeated 4 times)", async () => {
      for (let round = 0; round < 4; round++) {
        const p = await mk({ maxUsages: 3 });
        const rs = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => redeem(p.code, `emp-r${round}-${i}`, `ord-r${round}-${i}`, 30)));
        assert.deepEqual(outcomes(rs), { ok: 3, refused: 3 }, `round ${round}`);
        assert.equal(await usedCount(p.id), 3);
        assert.equal(await usageRows(p.id), 3);
      }
    });

    await t.test("the same employer double-submits: counted once", async () => {
      const p = await mk({ maxUsages: 5 });
      const rs = await Promise.allSettled([redeem(p.code, "emp-dup", "ord-d1"), redeem(p.code, "emp-dup", "ord-d1"), redeem(p.code, "emp-dup", "ord-d2")]);
      assert.equal(outcomes(rs).refused, 0); // a repeat is a no-op, not an error
      assert.equal(await usedCount(p.id), 1);
      assert.equal(await usageRows(p.id), 1);
      assert.ok(!(await quote(p.code, "emp-dup")).ok); // and it cannot be used again
    });

    await t.test("open orders: two employers opening an order for the last use at once, one is held back", async () => {
      const p = await mk({ maxUsages: 1 });
      const open = (employerId: string) =>
        db.transaction(async (tx) => {
          const held = await promoHoldRefusal(tx, p.code, employerId); // takes the per-code lock; the winner's order row is visible to the next
          if (held) throw new Refused(held);
          await tx.insert(schema.employerPayments).values({ employerId, orderId: `ord-${employerId}`, amountMinor: 1000, currency: "INR", status: "created", raw: { promo: { promoCode: p.code, discountMinor: 100 } } });
          await sleep(60);
        });
      const rs = await Promise.allSettled([open("emp-h1"), open("emp-h2")]);
      assert.deepEqual(outcomes(rs), { ok: 1, refused: 1 });
    });

    await t.test("a code without a product behaves as before (no cap enforced on settlement)", async () => {
      const p = await mk({ product: null, maxUsages: 1 });
      const rs = await Promise.allSettled([redeem(p.code, "emp-o1", "ord-o1", 20), redeem(p.code, "emp-o2", "ord-o2", 20)]);
      assert.deepEqual(outcomes(rs), { ok: 2, refused: 0 });
    });
  } finally {
    await db.$client.end().catch(() => undefined);
    await admin.query(`DROP SCHEMA ${scratch} CASCADE`);
    await admin.end();
  }
});
