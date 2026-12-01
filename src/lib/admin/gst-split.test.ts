import assert from "node:assert/strict";
import { test } from "node:test";

import { addGst, gstCsvCells, gstLine, gstOf, gstSegmentsLine, NO_GST, sumGst } from "./gst-split.ts";

const rs = (minor: number) => `₹${(minor / 100).toFixed(2)}`;

test("a Rajasthan buyer pays CGST + SGST that add up to the GST in the total", () => {
  const s = gstOf(118_000, "INR", { state: "Rajasthan" });
  assert.equal(s.mode, "intra");
  assert.deepEqual([s.cgstMinor, s.sgstMinor, s.igstMinor], [9_000, 9_000, 0]);
  assert.equal(gstLine(s, rs), "CGST ₹90.00 · SGST ₹90.00");
});

test("another state pays IGST only; an unknown state is IGST too", () => {
  assert.equal(gstLine(gstOf(118_000, "INR", { gstin: "27AAAAA0000A1Z5" }), rs), "IGST ₹180.00");
  assert.equal(gstOf(118_000, "INR", {}).mode, "inter");
});

test("a USD buyer is an export: no GST, labelled Export", () => {
  const s = gstOf(10_000, "USD", { state: "Rajasthan" });
  assert.equal(s.mode, "export");
  assert.equal(gstLine(s, rs), "Export");
  assert.deepEqual(gstCsvCells(s), { cgst: "0.00", sgst: "0.00", igst: "0.00", total: "0.00", type: "Export" });
});

test("an odd paisa lands on CGST and the CSV parts add up to the total GST", () => {
  const s = gstOf(100_001, "INR", { state: "Rajasthan" });
  const c = gstCsvCells(s);
  assert.equal(c.type, "CGST + SGST");
  assert.equal(Math.round((Number(c.cgst) + Number(c.sgst)) * 100), Math.round(Number(c.total) * 100));
  assert.equal(Math.round(Number(c.total) * 100), s.totalMinor - s.baseMinor);
});

test("totals add each segment apart over mixed rows (not 1-of-1) and skip exports", () => {
  const rows = [
    gstOf(118_000, "INR", { state: "Rajasthan" }),
    gstOf(118_000, "INR", { state: "Karnataka" }),
    gstOf(59_000, "INR", { state: "Karnataka" }),
    gstOf(50_000, "USD", {}),
  ];
  const t = sumGst(rows);
  assert.deepEqual(t, { cgstMinor: 9_000, sgstMinor: 9_000, igstMinor: 27_000, totalMinor: 45_000 });
  assert.equal(t.cgstMinor + t.sgstMinor + t.igstMinor, t.totalMinor);
  assert.equal(addGst(NO_GST, rows[3]), NO_GST);
  assert.equal(gstSegmentsLine(t, rs), "CGST ₹90.00 · SGST ₹90.00 · IGST ₹270.00");
  assert.equal(gstSegmentsLine(NO_GST, rs), "No GST");
});
