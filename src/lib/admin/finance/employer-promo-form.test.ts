import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PromoRow } from "./employer-promo.ts";
import { audienceLabel, emptyPromoForm, filterEmployers, formFromRow, nextDay, splitPromos, toPromoInput, validatePromoForm, type PromoFormValues } from "./employer-promo-form.ts";

const TODAY = "2026-12-04";
const good = (o: Partial<PromoFormValues> = {}): PromoFormValues => ({ ...emptyPromoForm(), code: " save10 ", description: " ten off ", product: "hiring_fee", discount: "10", maxUses: "5", expiresOn: "2026-12-05", ...o });
const row = (i: number, o: Partial<PromoRow> = {}): PromoRow => ({ id: `p${i}`, code: `C${i}`, description: null, product: "hiring_fee", status: "active", maxUses: 5, used: 0, discountPercent: 10, issuedAt: null, expiresAt: null, employers: [], ...o });

describe("splitPromos", () => {
  it("active goes left, inactive and expired go to past, none lost (25 rows, uneven)", () => {
    const rows = Array.from({ length: 25 }, (_, i) => row(i, { status: i % 5 === 0 ? "inactive" : i % 7 === 0 ? "expired" : "active" }));
    const { active, past } = splitPromos(rows);
    assert.equal(active.length + past.length, 25);
    assert.ok(active.every((r) => r.status === "active"));
    assert.ok(past.every((r) => r.status !== "active"));
    assert.equal(past.length, rows.filter((r) => r.status !== "active").length);
    assert.ok(past.some((r) => r.status === "expired") && past.some((r) => r.status === "inactive"));
  });
  it("empty in, empty out", () => assert.deepEqual(splitPromos([]), { active: [], past: [] }));
});

describe("audienceLabel", () => {
  it("all, one by name, many by count", () => {
    assert.equal(audienceLabel([]), "All employers");
    assert.equal(audienceLabel([{ name: "Acme Ltd" }]), "Acme Ltd");
    assert.equal(audienceLabel([{ name: "A" }, { name: "B" }, { name: "C" }]), "3 employers");
  });
});

describe("nextDay", () => {
  it("rolls month and year", () => {
    assert.equal(nextDay("2026-12-04"), "2026-12-05");
    assert.equal(nextDay("2026-12-31"), "2027-01-01");
    assert.equal(nextDay("2028-02-28"), "2028-02-29");
  });
});

describe("validatePromoForm", () => {
  it("accepts a good form", () => assert.deepEqual(validatePromoForm(good(), TODAY), {}));
  it("needs a code, a type and a date", () => {
    const e = validatePromoForm(good({ code: "   ", product: "", expiresOn: "" }), TODAY);
    assert.deepEqual(Object.keys(e).sort(), ["code", "expiresOn", "product"]);
  });
  it("discount must be a whole 1 to 100", () => {
    for (const d of ["", "0", "101", "-5", "10.5", "abc"]) assert.ok(validatePromoForm(good({ discount: d }), TODAY).discount, `discount ${d}`);
    for (const d of ["1", "50", "100"]) assert.equal(validatePromoForm(good({ discount: d }), TODAY).discount, undefined, `discount ${d}`);
  });
  it("max uses must be a whole 1 or more", () => {
    for (const d of ["", "0", "-1", "2.5"]) assert.ok(validatePromoForm(good({ maxUses: d }), TODAY).maxUses, `max ${d}`);
    assert.equal(validatePromoForm(good({ maxUses: "1" }), TODAY).maxUses, undefined);
  });
  it("expiry must be tomorrow or later, and a real day", () => {
    assert.ok(validatePromoForm(good({ expiresOn: TODAY }), TODAY).expiresOn);
    assert.ok(validatePromoForm(good({ expiresOn: "2026-12-03" }), TODAY).expiresOn);
    assert.ok(validatePromoForm(good({ expiresOn: "2026-02-30" }), TODAY).expiresOn);
    assert.equal(validatePromoForm(good({ expiresOn: "2026-12-05" }), TODAY).expiresOn, undefined);
  });
  it("an edited code may keep its current expiry", () => {
    assert.equal(validatePromoForm(good({ expiresOn: TODAY }), TODAY, TODAY).expiresOn, undefined);
    assert.ok(validatePromoForm(good({ expiresOn: "2026-12-03" }), TODAY, TODAY).expiresOn);
  });
  it("only-these-employers needs at least one", () => {
    assert.ok(validatePromoForm(good({ audience: "picked", employerIds: [] }), TODAY).employers);
    assert.equal(validatePromoForm(good({ audience: "picked", employerIds: ["e1", "e2"] }), TODAY).employers, undefined);
  });
});

describe("toPromoInput", () => {
  it("trims, upper-cases, numbers, and drops picked employers when open to all", () => {
    const i = toPromoInput(good({ audience: "all", employerIds: ["e1"] }));
    assert.deepEqual(i, { code: "SAVE10", description: "ten off", product: "hiring_fee", discountPercent: 10, maxUses: 5, expiresOn: "2026-12-05", employerIds: [] });
  });
  it("keeps 24 picked employers once each (22 distinct)", () => {
    const ids = Array.from({ length: 24 }, (_, i) => `e${i % 22}`);
    const i = toPromoInput(good({ audience: "picked", employerIds: ids }));
    assert.equal(i.employerIds.length, 22);
  });
});

describe("formFromRow", () => {
  it("round-trips a row with employers; expiry is the IST day", () => {
    const f = formFromRow(row(1, { code: "ABC", description: "d", product: "pro", discountPercent: 25, maxUses: 3, expiresAt: "2026-12-10T18:29:59.000Z", employers: [{ id: "e1", name: "A" }, { id: "e2", name: "B" }] }));
    assert.equal(f.expiresOn, "2026-12-10");
    assert.equal(f.audience, "picked");
    assert.deepEqual(f.employerIds, ["e1", "e2"]);
    assert.deepEqual(validatePromoForm(f, TODAY), {});
  });
  it("a code open to all with no cap", () => {
    const f = formFromRow(row(2, { maxUses: null, employers: [], expiresAt: null }));
    assert.equal(f.audience, "all");
    assert.equal(f.maxUses, "");
  });
});

describe("filterEmployers", () => {
  const all = Array.from({ length: 120 }, (_, i) => ({ id: `e${i}`, name: i % 3 === 0 ? `Acme ${i}` : `Beta ${i}` }));
  it("caps what is shown but reports the total", () => {
    const r = filterEmployers(all, "");
    assert.equal(r.shown.length, 50);
    assert.equal(r.total, 120);
  });
  it("matches case-insensitively and not 1-of-1", () => {
    const r = filterEmployers(all, " ACME ");
    assert.equal(r.total, 40);
    assert.ok(r.shown.every((x) => x.name.startsWith("Acme")));
    assert.equal(filterEmployers(all, "zzz").total, 0);
  });
});
