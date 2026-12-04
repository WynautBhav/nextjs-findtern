import assert from "node:assert/strict";
import test from "node:test";

import { PROMO_NOT_FOR_ACCOUNT, checkoutProductMinor, istDayEnd, productPromoProblem, promoProblem, withProductExpiry, type PromoRow } from "./promo-rules.ts";

const row: PromoRow & { product: string | null } = {
  code: "HIRE10",
  discountType: "percentage",
  discountValue: 10,
  maxUsages: 5,
  usedCount: 0,
  minOrderAmountMinor: null,
  validFrom: null,
  validUntil: null,
  isActive: true,
  product: "hiring_fee",
};
const emp = (over: Partial<Parameters<typeof productPromoProblem>[1]> = {}) => ({
  audience: "employer" as const,
  subjectId: "e1",
  allowedEmployerIds: [] as string[],
  productMinor: { hiring_fee: 50_000, stipend: 400_000 } as Record<string, number>,
  ...over,
});
/** The full check the quote runs for a product code: who and what, then the shared validity rules on the product amount. */
const check = (r: typeof row, ctx = emp(), now = new Date("2026-12-04T06:00:00Z")) =>
  productPromoProblem({ product: r.product! }, ctx) ?? promoProblem(withProductExpiry(r), (ctx.productMinor as Record<string, number>)[r.product!] ?? 0, "INR", now);

test("a code with no picked employers is open to every employer", () => {
  assert.equal(check(row), null);
  assert.equal(check(row, emp({ subjectId: "anyone-else" })), null);
});

test("a code with picked employers is for those employers only (one short message)", () => {
  const ctx = emp({ allowedEmployerIds: ["e1", "e2", "e3"] });
  assert.equal(check(row, ctx), null);
  assert.equal(check(row, { ...ctx, subjectId: "e3" }), null);
  assert.equal(check(row, { ...ctx, subjectId: "e9" }), PROMO_NOT_FOR_ACCOUNT);
  assert.equal(PROMO_NOT_FOR_ACCOUNT, "This code isn't available for your account.");
});

test("the allow-list is checked before the product, so a stranger learns nothing about the code", () => {
  assert.equal(check(row, emp({ allowedEmployerIds: ["e2"], productMinor: { pro: 100 } })), PROMO_NOT_FOR_ACCOUNT);
});

test("an intern can never use a product code", () => {
  assert.equal(check(row, emp({ audience: "intern" })), PROMO_NOT_FOR_ACCOUNT);
});

test("a checkout without the code's product is refused, naming the product", () => {
  assert.equal(check({ ...row, product: "stipend" }, emp({ productMinor: { hiring_fee: 50_000 } })), "This code is for Stipend.");
  assert.equal(check({ ...row, product: "pro" }, emp()), "This code is for Findtern Pro.");
  assert.equal(check({ ...row, product: "fulltime_conversion" }, emp()), "This code is for Full-time conversion.");
  assert.equal(check(row, emp({ productMinor: { hiring_fee: 0, stipend: 400_000 } })), "This code is for Hiring fee.");
  assert.equal(check(row, emp({ productMinor: {} })), "This code is for Hiring fee.");
});

test("checkoutProductMinor splits lines by product (20 mixed lines, not 1-of-1)", () => {
  const intern = (i: number) => ({ fullTime: false, charge: { totalMinor: 100_000 + i, perHireMinor: 10_000 } });
  const ft = { fullTime: true, charge: { totalMinor: 83_300, perHireMinor: 0 } };
  const lines = [...Array.from({ length: 18 }, (_, i) => intern(i)), ft, ft];
  const m = checkoutProductMinor(lines);
  assert.equal(m.hiring_fee, 180_000);
  assert.equal(m.stipend, 18 * 90_000 + (17 * 18) / 2);
  assert.equal(m.fulltime_conversion, 166_600);
  // the parts add up to the order
  assert.equal(m.hiring_fee! + m.stipend! + m.fulltime_conversion!, lines.reduce((s, l) => s + l.charge.totalMinor, 0));
  // an internship-only checkout holds no conversion; a due month (no fee) holds no hiring fee
  assert.equal(checkoutProductMinor([intern(0)]).fulltime_conversion, 0);
  assert.equal(checkoutProductMinor([{ fullTime: false, charge: { totalMinor: 90_000, perHireMinor: 0 } }]).hiring_fee, 0);
});

test("inactive and used-up codes are refused; max uses below 1 is dead", () => {
  assert.equal(check({ ...row, isActive: false }), "Invalid promo code");
  assert.equal(check({ ...row, usedCount: 5 }), "Promo code exhausted");
  assert.equal(check({ ...row, usedCount: 4 }), null);
  assert.equal(check({ ...row, maxUsages: 0 }), "Promo code exhausted");
});

test("expiry is the end of the expiry day in IST", () => {
  // expiry stored as 4 Dec 2026 00:00 IST (= 3 Dec 18:30Z): still good all of 4 Dec IST
  const expiry = new Date("2026-12-03T18:30:00Z");
  const r = { ...row, validUntil: expiry };
  assert.equal(check(r, emp(), new Date("2026-12-04T10:00:00Z")), null); // 15:30 IST on the day
  assert.equal(check(r, emp(), new Date("2026-12-04T18:29:59.998Z")), null); // 23:59:59.998 IST
  assert.equal(check(r, emp(), new Date("2026-12-04T18:30:00Z")), "Promo code expired"); // 00:00 IST next day
  assert.equal(check(r, emp(), new Date("2026-12-05T03:00:00Z")), "Promo code expired");
  // the same instant stored late in the day, or as a UTC midnight, lands on the same IST day
  assert.equal(istDayEnd(new Date("2026-12-04T18:29:00Z")).toISOString(), "2026-12-04T18:29:59.999Z");
  assert.equal(istDayEnd(new Date("2026-12-04T00:00:00Z")).toISOString(), "2026-12-04T18:29:59.999Z");
  assert.equal(istDayEnd(new Date("2026-12-04T18:30:00Z")).toISOString(), "2026-12-05T18:29:59.999Z");
});

test("an older code (no product) keeps its stored expiry instant", () => {
  const old = { ...row, product: null, validUntil: new Date("2026-12-03T18:30:00Z") };
  assert.equal(withProductExpiry(old).validUntil?.toISOString(), "2026-12-03T18:30:00.000Z");
  assert.equal(promoProblem(withProductExpiry(old), 1000, "INR", new Date("2026-12-04T10:00:00Z")), "Promo code expired");
});
