import assert from "node:assert/strict";
import { test } from "node:test";

import { redemptionsDataSet, type PromoRedemption } from "./intern-promo-redemptions.ts";

const row = (o: Partial<PromoRedemption> & { id: string }): PromoRedemption => ({
  who: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210", college: "JKLU", redeemedAt: "2026-11-20T06:00:00.000Z", paymentStatus: "paid", discountMinor: 62_500, currency: "INR", ...o,
});

test("the pop-up lists name, email, phone, college, date, payment status and discount, nothing else", () => {
  const set = redemptionsDataSet("NEW25", [row({ id: "u1" })]);
  assert.deepEqual(set.columns.map((c) => c.key), ["who", "email", "phone", "college", "redeemedAt", "payment", "discount"]);
  assert.deepEqual(set.rows[0], { id: "u1", who: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210", college: "JKLU", redeemedAt: "2026-11-20T06:00:00.000Z", payment: { label: "Paid", tone: "success" }, discount: 62_500 });
  assert.match(set.title, /NEW25/);
});

test("no college or no payment row stay empty, an unknown name falls back to the email", () => {
  const [r] = redemptionsDataSet("X", [row({ id: "u2", college: null, paymentStatus: null, who: null })]).rows;
  assert.equal(r.college, null);
  assert.equal(r.payment, null);
  assert.equal(r.who, "asha@example.com");
});

test("a USD order's discount is shown in INR paise at the business rule of 100 per dollar", () => {
  const [r] = redemptionsDataSet("X", [row({ id: "u3", currency: "USD", discountMinor: 250 })]).rows;
  assert.equal(r.discount, 25_000);
});

test("a failed payment reads as danger, a date sorts as ISO text", () => {
  const set = redemptionsDataSet("X", [row({ id: "u4", paymentStatus: "failed", redeemedAt: new Date("2026-11-21T00:00:00Z") })]);
  assert.deepEqual(set.rows[0].payment, { label: "Failed", tone: "danger" });
  assert.equal(set.rows[0].redeemedAt, "2026-11-21T00:00:00.000Z");
});

test("an empty code says so in the note and returns no rows", () => {
  const set = redemptionsDataSet("X", []);
  assert.equal(set.rows.length, 0);
  assert.match(set.note ?? "", /No one/);
});

test("a Seats filled figure higher than the records is explained, never silent", () => {
  const set = redemptionsDataSet("CODE40", [], 40);
  assert.equal(set.rows.length, 0);
  assert.match(set.note ?? "", /40 of the 40 seats filled have no redemption record/);
  assert.equal(redemptionsDataSet("NONE", [], 0).note, "No one has used this code yet.");
});
