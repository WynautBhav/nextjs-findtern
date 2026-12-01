import assert from "node:assert/strict";
import { test } from "node:test";

import { toCsv } from "../csv.ts";
import type { AdminInvoiceRow } from "../invoice-rows.ts";
import {
  adviceDocRow,
  collectDocuments,
  collegeDocRow,
  documentAccess,
  documentHref,
  DOCUMENT_COLUMNS,
  employerDocRow,
  filterDocuments,
  handleDocumentRequest,
  internDocRow,
  manualDocRow,
  parseDocumentFilters,
  renderDocument,
  type DocumentRow,
  type DocumentSource,
} from "./documents.ts";

const row = (o: Partial<DocumentRow> = {}): DocumentRow => ({
  kind: "invoice", party: "employer", partyName: "Acme", number: "021126-1", id: "e1", date: "2026-11-02T10:00:00.000Z", currency: "INR", amountMinor: 118_000,
  gst: { baseMinor: 100_000, cgstMinor: 9_000, sgstMinor: 9_000, igstMinor: 0, totalMinor: 118_000, mode: "intra" }, status: "paid", href: documentHref("invoice", "e1", "employer"), ...o,
});

const adminRow = (o: Partial<AdminInvoiceRow> = {}): AdminInvoiceRow => ({
  id: "o1", orderId: "order_1", paymentId: "pay_1", amountMinor: 118_000, currency: "INR", status: "paid", paidAt: "2026-11-02T10:00:00.000Z", createdAt: "2026-11-02T09:00:00.000Z",
  partyId: "p1", partyName: "Acme", partyEmail: "a@acme.in", buyer: { name: "Acme", state: "Rajasthan", pincode: "302001" }, displayNumber: "021126-1", ...o,
});

const source = (kind: DocumentSource["kind"], rows: DocumentRow[], party?: DocumentSource["party"], docs: Record<string, string> = {}): DocumentSource => ({
  kind, party, list: async () => rows, render: async (id) => (docs[id] ? { html: docs[id], fileName: `${id}.pdf`, number: id } : null),
});

test("filters: doc kind, search by party or number, employer currency, date range (India days)", () => {
  const rows = [
    row({ id: "a", partyName: "Acme", number: "021126-1" }),
    row({ id: "b", party: "employer", partyName: "Globex Inc", currency: "USD", number: "021126-2", date: "2026-10-01T00:00:00.000Z" }),
    row({ id: "c", kind: "advice", party: "candidate", partyName: "Asha Rao", number: "PAY-ABCD1234", gst: null, date: "2026-11-20T06:30:00.000Z" }),
  ];
  assert.deepEqual(filterDocuments(rows, { doc: "advice" }).map((r) => r.id), ["c"]);
  assert.deepEqual(filterDocuments(rows, { q: "globex" }).map((r) => r.id), ["b"]);
  assert.deepEqual(filterDocuments(rows, { q: "pay-abcd" }).map((r) => r.id), ["c"]);
  // Currency narrows employer documents; a candidate document is never shown under a currency filter.
  assert.deepEqual(filterDocuments(rows, { currency: "USD" }).map((r) => r.id), ["b"]);
  assert.deepEqual(filterDocuments(rows, { currency: "INR" }).map((r) => r.id), ["a"]);
  // 2 Nov 10:00 UTC is 15:30 IST on 2 Nov; 1 Oct 00:00 UTC is 1 Oct IST.
  assert.deepEqual(filterDocuments(rows, { from: "2026-11-02", to: "2026-11-02" }).map((r) => r.id), ["a"]);
  assert.deepEqual(filterDocuments(rows, { to: "2026-10-31" }).map((r) => r.id), ["b"]);
});

test("parseDocumentFilters ignores unknown values", () => {
  assert.deepEqual(parseDocumentFilters({ doc: "nope", currency: "EUR", q: " acme ", from: "x", to: "2026-11-30" }), { q: "acme", to: "2026-11-30" });
  assert.deepEqual(parseDocumentFilters({ doc: "credit-note", currency: "USD" }), { doc: "credit-note", currency: "USD" });
});

test("collectDocuments merges every source newest first, filters, and skips sources the doc filter excludes", async () => {
  const old = row({ id: "old", date: "2026-10-01T00:00:00.000Z" });
  const recent = row({ id: "new", date: "2026-11-05T00:00:00.000Z" });
  const cn = row({ id: "cn1", kind: "credit-note", number: "CN-051126-01" });
  let touched = 0;
  const spy: DocumentSource = { ...source("voucher", []), list: async () => (touched++, []) };
  const sources = [source("invoice", [old, recent], "employer"), source("credit-note", [cn]), spy];
  assert.deepEqual((await collectDocuments(sources, {})).map((r) => r.id), ["new", "cn1", "old"]);
  assert.equal(touched, 1);
  touched = 0;
  assert.deepEqual((await collectDocuments(sources, { doc: "credit-note" })).map((r) => r.id), ["cn1"]);
  assert.equal(touched, 0);
});

test("a source that is not plugged in simply contributes no rows", async () => {
  assert.deepEqual(await collectDocuments([source("invoice", [row()], "employer")], { doc: "voucher" }), []);
});

test("row mappers: employer, candidate (USD shown in rupees), college, manual and advice", () => {
  const e = employerDocRow(adminRow());
  assert.equal(e?.kind, "invoice");
  assert.equal(e?.party, "employer");
  assert.equal(e?.number, "021126-1");
  assert.equal(e?.gst?.mode, "intra");
  assert.equal(e?.href, "/api/admin/finance/document?kind=invoice&id=o1&party=employer");
  // Unpaid orders have no document.
  assert.equal(employerDocRow(adminRow({ status: "created" })), null);
  assert.equal(employerDocRow(adminRow({ status: "paid", amountMinor: 0 })), null);
  // A refunded order keeps its invoice; the status says so.
  assert.equal(employerDocRow(adminRow({ refundedMinor: 118_000 }))?.status, "refunded");
  // USD employer: stays dollars, an export with no GST.
  const usd = employerDocRow(adminRow({ currency: "USD", amountMinor: 50_000, buyer: { name: "Globex", country: "United States" } }));
  assert.equal(usd?.currency, "USD");
  assert.equal(usd?.gst?.mode, "export");

  // Candidate: always rupees. A dollar fee is shown at the fixed rate.
  const c = internDocRow(adminRow({ id: "i1", partyName: "Asha", displayNumber: undefined, invoiceNumber: "FT-INT/2026-27/0007", amountMinor: 118_000 }));
  assert.equal(c?.party, "candidate");
  assert.equal(c?.currency, "INR");
  assert.equal(c?.number, "FT-INT/2026-27/0007");
  const cUsd = internDocRow(adminRow({ id: "i2", currency: "USD", amountMinor: 1_000, displayNumber: undefined, invoiceNumber: "X-1" }));
  assert.equal(cUsd?.currency, "INR");
  assert.equal(cUsd?.amountMinor, 100_000);
  // A fee marked paid by flag only has no invoice.
  assert.equal(internDocRow(adminRow({ flagOnly: true })), null);

  // College: the id is the seat batch that holds the serial.
  const col = collegeDocRow(adminRow({ id: "ord", invoiceBatchId: "b1", invoiceNumber: "061126-1", displayNumber: undefined, buyer: { name: "JKLU", state: "Rajasthan", gstin: "08AAAAA0000A1Z5" } }));
  assert.equal(col?.id, "b1");
  assert.equal(col?.party, "college");
  assert.equal(col?.number, "061126-1");
  assert.equal(collegeDocRow(adminRow({ invoiceBatchId: null })), null);

  // Manual (payroll) invoice: dollar export; "created" reads as due.
  const raw = { kind: "manual_invoice", proposalId: "p1", period: { start: "2026-11-01", end: "2026-11-30" }, lines: [], issuedAt: "2026-11-30T06:00:00.000Z", invoiceBuyer: { name: "Acme Robotics Inc.", country: "United States" } };
  const m = manualDocRow({ id: "m1", invoiceNumber: "FT/2026-27/0042", status: "created", createdAt: new Date("2026-11-30T06:00:01Z"), paidAt: null, amountMinor: 400_000, raw }, "Acme Robotics Inc.");
  assert.equal(m?.kind, "manual");
  assert.equal(m?.status, "due");
  assert.equal(m?.currency, "USD");
  assert.equal(m?.gst?.mode, "export");
  assert.equal(m?.date, "2026-11-30T06:00:00.000Z");
  assert.equal(manualDocRow({ id: "m2", invoiceNumber: null, status: "created", createdAt: null, paidAt: null, amountMinor: 1, raw }, "x"), null);

  // Payment advice: not a tax invoice (no GST), always rupees.
  const a = adviceDocRow({ id: "po-abc-123-4567890a", amountMinor: 1_250_000, currency: "INR", paidAt: new Date("2026-11-20T06:30:00Z"), createdAt: null }, "Asha Rao");
  assert.equal(a.kind, "advice");
  assert.equal(a.party, "candidate");
  assert.equal(a.number, "PAY-4567890A");
  assert.equal(a.gst, null);
  assert.equal(adviceDocRow({ id: "p2", amountMinor: 500, currency: "USD", paidAt: null, createdAt: new Date("2026-11-01T00:00:00Z") }, "Asha").amountMinor, 50_000);
});

test("CSV columns are exactly the list's columns, in the same order, with the same cells", () => {
  const rows = [row(), row({ id: "c", kind: "advice", party: "candidate", partyName: "Asha, Rao", number: "PAY-1", gst: null, currency: "INR", amountMinor: 250_000 })];
  const csv = toCsv(rows, DOCUMENT_COLUMNS);
  const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
  assert.equal(lines[0], DOCUMENT_COLUMNS.map((c) => c.header).join(","));
  assert.deepEqual(DOCUMENT_COLUMNS.map((c) => c.header), ["Document", "For", "Party", "Number", "Date", "Currency", "Amount", "CGST", "SGST", "IGST", "Total GST", "GST type", "Status"]);
  assert.equal(lines[1], "Tax invoice,Employer,Acme,021126-1,2026-11-02,INR,1180.00,90.00,90.00,0.00,180.00,CGST + SGST,paid");
  // A payment advice is not a tax document: GST cells are blank. The comma in a name is quoted.
  assert.equal(lines[2], 'Payment advice,Candidate,"Asha, Rao",PAY-1,2026-11-02,INR,2500.00,,,,,,paid');
  // The list reads the same cells the file does.
  assert.deepEqual(DOCUMENT_COLUMNS.map((c) => String(c.value(rows[0]))), lines[1].split(","));
});

test("renderDocument: the source for the kind answers; an id the source does not hold is null (no cross-kind fallback)", async () => {
  const sources = [
    source("invoice", [], "employer", { e1: "<p>employer</p>" }),
    source("invoice", [], "college", { b1: "<p>college</p>" }),
    source("advice", [], undefined, { po1: "<p>advice</p>" }),
  ];
  assert.equal((await renderDocument(sources, "invoice", "e1"))?.html, "<p>employer</p>");
  assert.equal((await renderDocument(sources, "invoice", "b1"))?.html, "<p>college</p>");
  assert.equal(await renderDocument(sources, "invoice", "e1", "college"), null, "the party narrows the lookup");
  assert.equal(await renderDocument(sources, "advice", "e1"), null, "an invoice id is not a payment advice");
  assert.equal(await renderDocument(sources, "manual", "e1"), null, "nothing plugged in for this kind");
});

test("documentAccess: no session 401, not an admin 403, an admin without transactions:read 403", () => {
  assert.equal(documentAccess(null)?.status, 401);
  assert.equal(documentAccess({ role: "employer", permissions: ["*"] })?.status, 403);
  assert.equal(documentAccess({ role: "intern" })?.status, 403);
  assert.equal(documentAccess({ role: "admin", permissions: ["interns:read"] })?.status, 403);
  assert.equal(documentAccess({ role: "admin", permissions: [] })?.status, 403);
  assert.equal(documentAccess({ role: "admin", permissions: ["transactions:read"] }), null);
  assert.equal(documentAccess({ role: "admin", permissions: ["*"] }), null);
});

const admin = { role: "admin", permissions: ["transactions:read"] };
const sourcesFor = () => [
  source("invoice", [], "employer", { "emp-1": "<p>Acme invoice</p>" }),
  source("invoice", [], "college", { "batch-1": "<p>JKLU invoice</p>" }),
  source("advice", [], "candidate", { "po-1": "<p>Asha advice</p>" }),
];
const get = (qs: string, session: Parameters<typeof handleDocumentRequest>[1], sources = sourcesFor()) =>
  handleDocumentRequest(new URL(`https://t.test/api/admin/finance/document?${qs}`), session, sources);

test("document route: non-admin is refused before any lookup, and learns nothing about the id", async () => {
  let looked = 0;
  const spy = [{ ...source("invoice", [], "employer"), render: async () => (looked++, null) }];
  for (const session of [null, { role: "employer", permissions: ["*"] }, { role: "intern" }, { role: "admin", permissions: ["interns:read"] }]) {
    const res = await get("kind=invoice&id=emp-1", session, spy);
    assert.ok(res.status === 401 || res.status === 403);
    assert.equal(res.html, undefined);
  }
  assert.equal(looked, 0);
});

test("document route: admin gets the document HTML; unknown id and kind/id mismatch are the same 404", async () => {
  const ok = await get("kind=invoice&id=emp-1&party=employer", admin);
  assert.equal(ok.status, 200);
  assert.equal(ok.html, "<p>Acme invoice</p>");
  const unknown = await get("kind=invoice&id=nope", admin);
  const mismatch = await get("kind=advice&id=emp-1", admin);
  const crossParty = await get("kind=invoice&id=emp-1&party=college", admin);
  for (const res of [unknown, mismatch, crossParty]) {
    assert.equal(res.status, 404);
    assert.equal(res.html, undefined);
    assert.equal(res.error, "There is no document for this record.");
  }
  // The refusal never echoes another party's name or number.
  assert.ok(!JSON.stringify(mismatch).includes("Acme"));
});

test("document route: malformed input is a 400, not a lookup", async () => {
  for (const qs of ["kind=bogus&id=x", "kind=invoice&id=", "kind=invoice&id=" + "a".repeat(65), "kind=invoice&id=a%20b%27--", "kind=invoice&id=x&party=hacker"]) {
    assert.equal((await get(qs, admin)).status, 400, qs);
  }
});
