import assert from "node:assert/strict";
import { test } from "node:test";

import { promoAudit, promoAuditLine, promoTermsFromRow } from "./payment-audit.ts";

const rs = (minor: number) => `₹${(minor / 100).toFixed(0)}`;

test("a percentage code reports the code's own percent, the discount and the net payable", () => {
  const a = promoAudit({ code: "SAVE10", discountMinor: 20_000, amountMinor: 180_000, terms: { type: "percentage", value: 10, collegeId: null } });
  assert.equal(a.codeLabel, "SAVE10");
  assert.equal(a.discountPercent, 10);
  assert.equal(a.discountMinor, 20_000);
  assert.equal(a.netPayableMinor, 180_000);
  assert.equal(a.recorded, true);
});

test("a flat code has its percent computed from what was paid and what was taken off", () => {
  const a = promoAudit({ code: "FLAT500", discountMinor: 50_000, amountMinor: 150_000, terms: { type: "fixed", value: 50_000, collegeId: null } });
  assert.equal(a.discountPercent, 25);
});

test("the one-time hiring fee is never discounted, so it is left out of the percent base", () => {
  const a = promoAudit({ code: null, discountMinor: 10_000, amountMinor: 190_000, feeMinor: 100_000 });
  assert.equal(a.codeLabel, "Upfront discount");
  assert.equal(a.discountPercent, 10);
});

test("a college code is labelled as one", () => {
  assert.equal(promoAudit({ code: "JKLU25", discountMinor: 0, amountMinor: 0, terms: { type: "percentage", value: 100, collegeId: "c1" } }).codeLabel, "College code: JKLU25");
  assert.equal(promoAudit({ code: "ALMA", discountMinor: 0, amountMinor: 0, collegePromo: true }).codeLabel, "College code: ALMA");
});

test("a legacy row with a code but no recorded discount stays honest", () => {
  const a = promoAudit({ code: "OLD", discountMinor: 0, amountMinor: 118_000 });
  assert.equal(a.recorded, false);
  assert.equal(a.discountPercent, null);
  assert.equal(promoAuditLine(a, rs), "OLD · discount not recorded");
});

test("no code and no discount reads as no promo", () => {
  const a = promoAudit({ code: null, discountMinor: 0, amountMinor: 118_000 });
  assert.equal(a.codeLabel, null);
  assert.equal(promoAuditLine(a, rs), "No promo");
});

test("the line names code, percent, amount and net", () => {
  const a = promoAudit({ code: "SAVE10", discountMinor: 20_000, amountMinor: 180_000, terms: { type: "percentage", value: 10, collegeId: null } });
  assert.equal(promoAuditLine(a, rs), "SAVE10 · 10% · −₹200 · net ₹1800");
});

test("promoTermsFromRow reads the stored columns", () => {
  assert.deepEqual(promoTermsFromRow({ discountType: "percentage", discountValue: 15, collegeId: null }), { type: "percentage", value: 15, collegeId: null });
});

test("auditEntries lists the four promo facts and the GST on the net, in labelled rows", async () => {
  const { auditEntries } = await import("./payment-audit.ts");
  const { gstOf } = await import("./gst-split.ts");
  const audit = promoAudit({ code: "SAVE10", discountMinor: 20_000, amountMinor: 118_000, terms: { type: "percentage", value: 10, collegeId: null } });
  const labels = (e: { label: string }[]) => e.map((x) => x.label);
  const intra = auditEntries(audit, gstOf(118_000, "INR", { state: "Rajasthan" }), rs);
  assert.deepEqual(labels(intra), ["Code applied", "Discount %", "Discount", "Net payable (GST included)", "CGST", "SGST", "Total GST"]);
  assert.deepEqual(intra.map((x) => x.value), ["SAVE10", "10%", "−₹200", "₹1180", "₹90", "₹90", "₹180"]);
  assert.deepEqual(labels(auditEntries(audit, gstOf(118_000, "INR", { state: "Karnataka" }), rs)).slice(4), ["IGST", "Total GST"]);
  const usd = auditEntries(promoAudit({ code: null, discountMinor: 0, amountMinor: 10_000 }), gstOf(10_000, "USD", {}), rs);
  assert.deepEqual(usd.slice(4).map((x) => [x.label, x.value]), [["GST", "Export, no GST"]]);
  assert.equal(usd[0].value, "None");
  const legacy = auditEntries(promoAudit({ code: "OLD", discountMinor: 0, amountMinor: 118_000 }), gstOf(118_000, "INR", {}), rs);
  assert.deepEqual([legacy[1].value, legacy[2].value], ["Not recorded", "Not recorded"]);
});

test("auditLine puts the GST split and the promo audit in one short line for a record list", async () => {
  const { auditLine } = await import("./payment-audit.ts");
  const { gstOf } = await import("./gst-split.ts");
  const audit = promoAudit({ code: "SAVE10", discountMinor: 20_000, amountMinor: 118_000, terms: { type: "percentage", value: 10, collegeId: null } });
  assert.equal(auditLine(gstOf(118_000, "INR", { state: "Rajasthan" }), audit, rs), "CGST ₹90 · SGST ₹90 · SAVE10 · 10% · −₹200 · net ₹1180");
  assert.equal(auditLine(gstOf(118_000, "INR", { state: "Karnataka" }), promoAudit({ code: null, discountMinor: 0, amountMinor: 118_000 }), rs), "IGST ₹180");
  assert.equal(auditLine(gstOf(10_000, "USD", {}), null, rs), "Export, no GST");
  assert.equal(auditLine(null, null, rs), "");
});
