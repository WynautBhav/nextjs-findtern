import assert from "node:assert/strict";
import test from "node:test";

import { gstOf } from "../admin/gst-split.ts";
import { placeOfSupply } from "../gst.ts";
import { creditNoteHtml, type CreditNoteInput } from "../invoice.ts";

const seller = { name: "Findtern", address: "Jaipur", gstin: "08AAGCF2512F1Z0", email: "accounts@findtern.test" };
const input = (buyer: { state?: string; country?: string }, currency = "INR", amountMinor = 118_000, over: Partial<CreditNoteInput> = {}): CreditNoteInput => ({
  creditNoteNo: "CN-021226-03",
  date: new Date("2026-12-02T05:00:00Z"),
  againstInvoiceNo: "021126-14",
  againstInvoiceDate: new Date("2026-11-02T05:00:00Z"),
  currency,
  split: gstOf(amountMinor, currency, buyer),
  reason: "Refund: intern left in week 2",
  seller,
  buyer: { name: "Acme Pvt Ltd", ...buyer, place: placeOfSupply({ ...buyer, currency }) },
  ...over,
});

test("the document is titled Credit note and names itself, the invoice it reverses and its date, and the reason", () => {
  const html = creditNoteHtml(input({ state: "Rajasthan" }));
  assert.match(html, /<title>Credit note CN-021226-03<\/title>/);
  assert.match(html, />CREDIT NOTE</);
  assert.doesNotMatch(html, />INVOICE</);
  assert.match(html, /CN-021226-03/);
  assert.match(html, /021126-14/);
  assert.match(html, /02-11-26/);
  assert.match(html, /Refund: intern left in week 2/);
  assert.match(html, /Acme Pvt Ltd/);
});

test("a Rajasthan buyer's credit prints CGST and SGST, other states IGST, a dollar buyer an export note", () => {
  const rj = creditNoteHtml(input({ state: "Rajasthan" }));
  assert.match(rj, /CGST 9%[\s\S]*SGST 9%/);
  assert.doesNotMatch(rj, /IGST 18%/);
  const mh = creditNoteHtml(input({ state: "Maharashtra" }));
  assert.match(mh, /IGST 18%/);
  assert.doesNotMatch(mh, /CGST 9%/);
  const us = creditNoteHtml(input({ country: "United States" }, "USD", 50_000));
  assert.match(us, /Not applicable/);
  assert.match(us, /Export of services/);
});

test("the credited amounts print: taxable value and the total credited", () => {
  const html = creditNoteHtml(input({ state: "Rajasthan" }));
  assert.match(html, /Taxable value<\/span><span>[^<]*1,000\.00/);
  assert.match(html, /Total credited<\/span><span>[^<]*1,180\.00/);
});

test("text typed by staff is escaped, never markup", () => {
  const html = creditNoteHtml(input({ state: "Rajasthan" }, "INR", 118_000, { reason: `<script>alert(1)</script>` }));
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});
