import test from "node:test";
import assert from "node:assert/strict";

import { billingAddressProblem, frozenAddress, gstinStateError, placeOfSupply, splitGst, stateCodeFromPincode } from "./gst.ts";

test("PIN codes resolve to GST state codes", () => {
  assert.equal(stateCodeFromPincode("302001"), "08"); // Jaipur
  assert.equal(stateCodeFromPincode("342001"), "08"); // Jodhpur
  assert.equal(stateCodeFromPincode("560001"), "29"); // Bengaluru
  assert.equal(stateCodeFromPincode("400001"), "27"); // Mumbai
  assert.equal(stateCodeFromPincode("500001"), "36"); // Hyderabad
  assert.equal(stateCodeFromPincode("110001"), "07"); // Delhi
  assert.equal(stateCodeFromPincode("403001"), "30"); // Goa
  assert.equal(stateCodeFromPincode("834001"), "20"); // Ranchi
  assert.equal(stateCodeFromPincode("800001"), "10"); // Patna
  assert.equal(stateCodeFromPincode("12345"), null);
  assert.equal(stateCodeFromPincode("012345"), null);
});

test("Rajasthan buyer: 9% CGST + 9% SGST", () => {
  const split = splitGst(118000, placeOfSupply({ currency: "INR", pincode: "302001" }));
  assert.equal(split.mode, "intra");
  assert.equal(split.baseMinor, 100000);
  assert.equal(split.cgstMinor, 9000);
  assert.equal(split.sgstMinor, 9000);
  assert.equal(split.igstMinor, 0);
});

test("Other state: 18% IGST", () => {
  const split = splitGst(118000, placeOfSupply({ currency: "INR", pincode: "400001" }));
  assert.equal(split.mode, "inter");
  assert.equal(split.igstMinor, 18000);
  assert.equal(split.cgstMinor + split.sgstMinor, 0);
});

test("GSTIN beats PIN code", () => {
  const place = placeOfSupply({ currency: "INR", gstin: "08ABCDE1234F1Z5", pincode: "560001" });
  assert.deepEqual(place, { kind: "india", stateCode: "08", stateName: "Rajasthan" });
});

test("profile state is the last fallback", () => {
  const place = placeOfSupply({ currency: "INR", state: "Rajasthan" });
  assert.equal(place.kind === "india" && place.stateCode, "08");
});

test("USD or foreign buyer: no GST", () => {
  assert.equal(splitGst(21000, placeOfSupply({ currency: "USD" })).mode, "export");
  assert.equal(splitGst(21000, placeOfSupply({ currency: "INR", country: "Qatar" })).igstMinor, 0);
});

test("parts always sum to the total", () => {
  for (const total of [1, 99, 249900, 2100000, 123457]) {
    for (const pin of ["302001", "560001"]) {
      const s = splitGst(total, placeOfSupply({ currency: "INR", pincode: pin }));
      assert.equal(s.baseMinor + s.cgstMinor + s.sgstMinor + s.igstMinor, total);
    }
  }
});

test("GSTIN: format and a real state code, nothing else gets through", async () => {
  const { isGstinFormat } = await import("./gstin.ts");
  assert.equal(isGstinFormat("27AAPFU0939F1ZV"), true);
  assert.equal(isGstinFormat(" 27aapfu0939f1zv "), true, "case and spaces are forgiven");
  assert.equal(isGstinFormat("27AAPFU0939F1XV"), false, "the 14th character is Z");
  assert.equal(isGstinFormat("27AAPFU0939F1Z"), false);
  assert.equal(isGstinFormat("AAAAAAAAAAAAAAA"), false);
  assert.equal(isGstinFormat(""), false);
  // The state prefix chooses CGST+SGST or IGST, so it must be one the register knows.
  const { stateCodeFromGstin } = await import("./gst.ts");
  assert.equal(stateCodeFromGstin("27AAPFU0939F1ZV"), "27");
  assert.equal(stateCodeFromGstin("99AAPFU0939F1ZV"), null);
});

test("every Indian metro and state capital's PIN lands in the right GST state", () => {
  const cases: [string, string, string][] = [
    ["302001", "08", "Jaipur"], ["313001", "08", "Udaipur"], ["324001", "08", "Kota"], ["301001", "08", "Alwar"], ["345001", "08", "Jaisalmer"],
    ["110001", "07", "Delhi"], ["122001", "06", "Gurugram"], ["201301", "09", "Noida"], ["226001", "09", "Lucknow"],
    ["141001", "03", "Ludhiana"], ["160017", "04", "Chandigarh"], ["171001", "02", "Shimla"], ["190001", "01", "Srinagar"], ["194101", "38", "Leh"],
    ["248001", "05", "Dehradun"], ["380001", "24", "Ahmedabad"], ["395003", "24", "Surat"], ["400001", "27", "Mumbai"], ["411001", "27", "Pune"],
    ["403001", "30", "Panaji"], ["560001", "29", "Bengaluru"], ["600001", "33", "Chennai"], ["682001", "32", "Kochi"], ["695001", "32", "Thiruvananthapuram"],
    ["500001", "36", "Hyderabad"], ["520001", "37", "Vijayawada"], ["700001", "19", "Kolkata"], ["751001", "21", "Bhubaneswar"],
    ["800001", "10", "Patna"], ["834001", "20", "Ranchi"], ["462001", "23", "Bhopal"], ["452001", "23", "Indore"], ["492001", "22", "Raipur"],
    ["781001", "18", "Guwahati"], ["737101", "11", "Gangtok"], ["795001", "14", "Imphal"], ["799001", "16", "Agartala"],
  ];
  for (const [pin, code, city] of cases) assert.equal(stateCodeFromPincode(pin), code, `${city} ${pin}`);
});

test("only Rajasthan PINs (30 to 34) get CGST+SGST; the neighbours never do", () => {
  // The tax-critical boundary: one prefix either side of Rajasthan's circle.
  for (const pin of ["290001", "350001", "282001", "360001", "110001", "380001", "452001"]) {
    assert.equal(splitGst(118000, placeOfSupply({ currency: "INR", pincode: pin })).mode, "inter", pin);
  }
  for (const pin of ["301001", "310001", "320001", "330001", "340001"]) {
    assert.equal(splitGst(118000, placeOfSupply({ currency: "INR", pincode: pin })).mode, "intra", pin);
  }
});

test("a GSTIN must agree with the chosen state", () => {
  assert.match(gstinStateError("27AAPFU0939F1ZV", "Rajasthan") ?? "", /27 \(Maharashtra\)/);
  assert.equal(gstinStateError("08AAPFU0939F1ZV", "Rajasthan"), null);
  assert.equal(gstinStateError("08AAPFU0939F1ZV", "Atlantis"), null);
});

test("an intern needs a state and a real PIN code before paying", () => {
  assert.equal(billingAddressProblem({ state: "Rajasthan", pincode: "302001" }), null);
  assert.match(billingAddressProblem({ state: "", pincode: "302001" }) ?? "", /state/i);
  assert.match(billingAddressProblem({ state: "Rajasthan", pincode: "" }) ?? "", /PIN/);
  assert.match(billingAddressProblem({ state: "Rajasthan", pincode: "3020" }) ?? "", /PIN/);
  assert.match(billingAddressProblem({ state: "Rajasthan", pincode: "012345" }) ?? "", /PIN/);
  assert.match(billingAddressProblem({ state: "  ", pincode: null }) ?? "", /state/i);
  assert.equal(billingAddressProblem({ state: "Rajasthan", pincode: " 302001 " }), null);
});

test("the address frozen on a payment wins over the profile, which only fills old rows", () => {
  const profile = { state: "Karnataka", pincode: "560001" };
  assert.deepEqual(frozenAddress({ buyer: { state: "Rajasthan", pincode: "302001" } }, profile), { state: "Rajasthan", pincode: "302001" });
  assert.deepEqual(frozenAddress({}, profile), profile);
  assert.deepEqual(frozenAddress(null, profile), profile);
  assert.deepEqual(frozenAddress({ buyer: "junk" }, profile), profile);
  assert.deepEqual(frozenAddress({}, { state: null, pincode: null }), { state: "", pincode: "" });
});
