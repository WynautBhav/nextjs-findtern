import assert from "node:assert/strict";
import { test } from "node:test";

import { splitGst, placeOfSupply } from "../../gst.ts";
import { buyerChanged, currentBuyerOf, frozenBuyerOf, reissuePlan, type ReissueOriginal } from "./reissue.ts";

const jaipur = { gstin: null, state: "Rajasthan", pincode: "302001", country: "India" };
const delhi = { gstin: null, state: "Delhi", pincode: "110001", country: "India" };
const lines = [{ label: "Hiring fee", amountMinor: 590000 }];
const original = (over: Partial<ReissueOriginal> = {}): ReissueOriginal => ({
  invoiceNumber: "021126-12", invoiceDate: "2026-11-02T06:00:00.000Z", amountMinor: 590000, currency: "INR", buyer: jaipur, lines, ...over,
});

test("Rajasthan to Delhi flips CGST+SGST to IGST", () => {
  const p = reissuePlan(original(), delhi);
  assert.equal(p.needed, true);
  if (!p.needed) return;
  assert.equal(p.creditNote.reasonCode, "tax_correction");
  assert.equal(p.creditNote.originalInvoiceNumber, "021126-12");
  assert.equal(p.creditNote.amountMinor, 590000);
  assert.equal(p.creditNote.gst.mode, "intra");
  assert.equal(p.newInvoice.gst.mode, "inter");
  assert.equal(p.newInvoice.gst.igstMinor, 90000);
  assert.equal(p.newInvoice.amountMinor, 590000);
  assert.deepEqual(p.newInvoice.lines, lines);
  assert.equal(p.newInvoice.buyer.state, "Delhi");
  assert.equal(p.summary, "CGST ₹450.00 + SGST ₹450.00 reversed; IGST ₹900.00 charged");
});

test("Delhi to Rajasthan flips IGST to CGST+SGST", () => {
  const p = reissuePlan(original({ buyer: delhi }), jaipur);
  assert.ok(p.needed);
  if (p.needed) assert.equal(p.summary, "IGST ₹900.00 reversed; CGST ₹450.00 + SGST ₹450.00 charged");
});

test("GSTIN-only change keeps the split but still needs a reissue", () => {
  const old = { ...delhi, gstin: "07AAAAA0000A1Z5" };
  const next = { ...delhi, gstin: "07BBBBB1111B1Z5" };
  const p = reissuePlan(original({ buyer: old }), next);
  assert.ok(p.needed);
  if (!p.needed) return;
  assert.equal(p.creditNote.gst.mode, "inter");
  assert.equal(p.newInvoice.gst.mode, "inter");
  assert.match(p.summary, /IGST ₹900.00 reversed; IGST ₹900.00 charged; GSTIN 07AAAAA0000A1Z5 to 07BBBBB1111B1Z5/);
});

test("same place and same GSTIN (case and spaces ignored) needs nothing", () => {
  const p = reissuePlan(original({ buyer: { ...jaipur, gstin: "08AAAAA0000A1Z5" } }), { ...jaipur, gstin: " 08aaaaa0000a1z5 ", pincode: "302017" });
  assert.deepEqual(p, { needed: false, reason: "same_buyer" });
});

test("USD never reissues for GST", () => {
  const p = reissuePlan(original({ currency: "USD", amountMinor: 5900 }), delhi);
  assert.deepEqual(p, { needed: false, reason: "export" });
  assert.equal(buyerChanged(jaipur, delhi, "USD"), false);
});

test("an Indian buyer who moves abroad needs a reissue (IGST to export)", () => {
  const p = reissuePlan(original({ buyer: delhi }), { gstin: null, state: "New York", pincode: null, country: "United States" });
  assert.ok(p.needed);
  if (p.needed) assert.equal(p.newInvoice.gst.mode, "export");
});

test("paise rounding matches splitGst on odd amounts", () => {
  const amountMinor = 100002; // odd tax paisa: the extra one goes to CGST
  const p = reissuePlan(original({ amountMinor }), delhi);
  assert.ok(p.needed);
  if (!p.needed) return;
  assert.deepEqual(p.creditNote.gst, splitGst(amountMinor, placeOfSupply({ currency: "INR", state: "Rajasthan", pincode: "302001", country: "India" })));
  assert.deepEqual(p.newInvoice.gst, splitGst(amountMinor, placeOfSupply({ currency: "INR", state: "Delhi", pincode: "110001", country: "India" })));
  const g = p.creditNote.gst;
  assert.equal(g.baseMinor + g.cgstMinor + g.sgstMinor, amountMinor);
  assert.equal(g.cgstMinor - g.sgstMinor, 1);
});

test("a buyer with no usable state is taxed as unknown (IGST) and compares by that", () => {
  assert.equal(buyerChanged({ gstin: null, state: null, pincode: null, country: null }, { gstin: null, state: "", pincode: "", country: "" }, "INR"), false);
  assert.equal(buyerChanged({ gstin: null, state: null, pincode: null, country: null }, delhi, "INR"), true);
});

test("employer: frozen is raw.invoiceBuyer, current is the employers row; no snapshot means nothing frozen", () => {
  const live = { companyName: "Acme", gstNumber: "29ABCDE1234F1Z5", state: "Karnataka", country: "India", billingPincode: "560001" };
  const raw = { invoiceBuyer: { name: "Acme", gstin: null, state: "Rajasthan", country: "India", pincode: "302001" } };
  assert.deepEqual(frozenBuyerOf("employer", raw), { gstin: null, state: "Rajasthan", pincode: "302001", country: "India" });
  assert.equal(frozenBuyerOf("employer", {}), null);
  assert.equal(frozenBuyerOf("employer", null), null);
  assert.deepEqual(currentBuyerOf({ kind: "employer", employer: live }), { gstin: "29ABCDE1234F1Z5", state: "Karnataka", pincode: "560001", country: "India" });
  assert.equal(buyerChanged(frozenBuyerOf("employer", raw)!, currentBuyerOf({ kind: "employer", employer: live }), "INR"), true);
});

test("intern: frozen is raw.buyer {state,pincode} (no GSTIN, India); current is the onboarding row", () => {
  assert.deepEqual(frozenBuyerOf("intern", { buyer: { state: "Rajasthan", pincode: "302001" } }), { gstin: null, state: "Rajasthan", pincode: "302001", country: "India" });
  assert.equal(frozenBuyerOf("intern", { promoCode: "X" }), null);
  assert.deepEqual(currentBuyerOf({ kind: "intern", state: "Delhi", pincode: "110001" }), delhi);
});

test("college: nothing is frozen (seat invoices read colleges live), current is gstin + state", () => {
  assert.equal(frozenBuyerOf("college", { anything: 1 }), null);
  assert.deepEqual(currentBuyerOf({ kind: "college", gstin: "08AAAAA0000A1Z5", state: "Rajasthan" }), { gstin: "08AAAAA0000A1Z5", state: "Rajasthan", pincode: null, country: "India" });
});
