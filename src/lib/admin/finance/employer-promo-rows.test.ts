import assert from "node:assert/strict";
import test from "node:test";

import { endOfIstDay, istToday, promoExpiryDayProblem, promoInputSchema } from "./employer-promo-input.ts";
import { buildEmployerPromoRows, type PromoAllowed, type PromoSource } from "./employer-promo-rows.ts";

const NOW = new Date("2026-12-04T10:00:00Z");
const DAY = 86_400_000;

/** `usedCount` is what the cached column says; it is deliberately wrong on every row below. */
const code = (i: number, over: Partial<PromoSource> & { usedCount?: number } = {}): PromoSource & { usedCount: number } => ({
  id: `p${i}`,
  code: `CODE${String(i).padStart(2, "0")}`,
  description: `Offer ${i}`,
  product: "hiring_fee",
  discountType: "percentage",
  discountValue: 10 + (i % 5),
  maxUsages: 100,
  isActive: true,
  createdAt: new Date(NOW.getTime() - i * DAY),
  validFrom: new Date(NOW.getTime() - i * DAY),
  validUntil: new Date(NOW.getTime() + 10 * DAY),
  usedCount: 999,
  ...over,
});

test("22 codes: newest first, used comes from real redemptions even when used_count disagrees, status per row", () => {
  const promos = Array.from({ length: 22 }, (_, i) => code(i));
  promos[3] = code(3, { isActive: false });
  promos[4] = code(4, { validUntil: new Date(NOW.getTime() - DAY) });
  promos[5] = code(5, { isActive: false, validUntil: new Date(NOW.getTime() - DAY) }); // switched off wins
  const used = new Map([["p0", 7], ["p3", 2], ["p21", 1]]);
  const rows = buildEmployerPromoRows([...promos].reverse(), used, [], NOW);
  assert.equal(rows.length, 22);
  assert.deepEqual(rows.map((r) => r.id).slice(0, 3), ["p0", "p1", "p2"]);
  assert.equal(rows[0].used, 7);
  assert.equal(rows[3].used, 2);
  assert.equal(rows[21].used, 1);
  assert.equal(rows[1].used, 0); // used_count says 999, there are no redemptions
  assert.equal(rows.reduce((s, r) => s + r.used, 0), 10);
  assert.deepEqual(rows.slice(3, 6).map((r) => r.status), ["inactive", "expired", "inactive"]);
  assert.equal(rows.filter((r) => r.status === "active").length, 19);
});

test("the row carries description, product, cap, percent, dates and the allow-list (empty = open to everyone)", () => {
  const allowed: PromoAllowed[] = [
    { promoCodeId: "p1", employerId: "e2", name: "Zeta Ltd" },
    { promoCodeId: "p1", employerId: "e1", name: "Acme" },
    { promoCodeId: "p1", employerId: "e3", name: null },
    { promoCodeId: "other", employerId: "e9", name: "Not mine" },
  ];
  const [open, limited] = buildEmployerPromoRows([code(0), code(1, { maxUsages: null, product: null })], new Map(), allowed, NOW);
  assert.deepEqual(open.employers, []);
  assert.equal(open.description, "Offer 0");
  assert.equal(open.product, "hiring_fee");
  assert.equal(open.maxUses, 100);
  assert.equal(open.discountPercent, 10);
  assert.equal(open.expiresAt, new Date(NOW.getTime() + 10 * DAY).toISOString());
  assert.deepEqual(limited.employers.map((e) => e.name), ["Acme", "Unnamed company", "Zeta Ltd"]);
  assert.equal(limited.maxUses, null);
  assert.equal(limited.product, null);
});

test("legacy discounts: a full waiver reads 100, a fixed amount has no percent", () => {
  const rows = buildEmployerPromoRows([code(0, { discountType: "full_waiver", discountValue: 0 }), code(1, { discountType: "fixed", discountValue: 50_000 }), code(2, { product: "bogus" })], new Map(), [], NOW);
  assert.deepEqual(rows.map((r) => r.discountPercent), [100, 0, 12]);
  assert.equal(rows[2].product, null);
});

test("the IST day: end of day is 18:29:59.999Z, today is not a valid expiry, tomorrow is, an unchanged expiry is left alone", () => {
  assert.equal(endOfIstDay("2026-12-10").toISOString(), "2026-12-10T18:29:59.999Z");
  const lateEvening = new Date("2026-12-04T19:00:00Z"); // 00:30 on the 5th in India
  assert.equal(istToday(lateEvening), "2026-12-05");
  assert.equal(istToday(new Date("2026-12-04T18:29:00Z")), "2026-12-04");
  assert.equal(promoExpiryDayProblem("2026-12-05", NOW), null);
  assert.ok(promoExpiryDayProblem("2026-12-04", NOW));
  assert.ok(promoExpiryDayProblem("2026-12-05", lateEvening));
  assert.equal(promoExpiryDayProblem("2026-12-04", NOW, endOfIstDay("2026-12-04")), null);
});

test("the body schema accepts the sketch's shape and refuses impossible dates without throwing", () => {
  const ok = { code: " spring-10 ", description: " Spring ", product: "pro", discountPercent: 100, maxUses: 100_000, expiresOn: "2027-01-31", employerIds: [] };
  const parsed = promoInputSchema.safeParse(ok);
  assert.ok(parsed.success);
  assert.equal(parsed.data.code, "spring-10");
  for (const expiresOn of ["2027-02-30", "2027-13-01", "9999-99-99", "2027-1-1", ""]) assert.equal(promoInputSchema.safeParse({ ...ok, expiresOn }).success, false, expiresOn);
});

test("Used opens who used it: each use with its employer, date, discount and currency, newest first, per code", () => {
  const promos = Array.from({ length: 22 }, (_, i) => code(i));
  const uses = promos.flatMap((p, i) =>
    Array.from({ length: i % 4 }, (_, k) => ({ promoCodeId: p.id, employerId: `e${k}`, company: k === 2 ? null : `Co ${k}`, at: new Date(NOW.getTime() - (k + 1) * DAY), discountMinor: 1000 * (k + 1), currency: k === 1 ? "usd" : null, orderId: `order_${i}_${k}` })),
  );
  const rows = buildEmployerPromoRows(promos, new Map(), [], NOW, uses);
  assert.equal(rows.length, 22);
  for (const r of rows) {
    const i = Number(r.id.replace(/\D/g, ""));
    assert.equal(r.usedBy?.length, i % 4, r.id);
    // Newest first, and only this code's uses.
    assert.deepEqual(r.usedBy?.map((u) => u.orderId), Array.from({ length: i % 4 }, (_, k) => `order_${i}_${k}`));
  }
  const three = rows.find((r) => r.usedBy?.length === 3)!;
  assert.deepEqual(three.usedBy!.map((u) => [u.company, u.currency, u.discountMinor]), [["Co 0", "INR", 1000], ["Co 1", "USD", 2000], ["Unknown employer", "INR", 3000]]);
  // No uses passed (older callers): an empty list, never undefined.
  assert.deepEqual(buildEmployerPromoRows([code(0)], new Map(), [], NOW)[0].usedBy, []);
});
