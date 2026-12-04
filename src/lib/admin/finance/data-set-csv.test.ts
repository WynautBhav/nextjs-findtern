import test from "node:test";
import assert from "node:assert/strict";

import { toCsv } from "../csv.ts";
import type { DataColumn, DataRow } from "./data-set.ts";
import { dataCellText, dataCsvColumn } from "./data-set-csv.ts";

const columns: DataColumn[] = [
  { key: "name", header: "Candidate" },
  { key: "amount", header: "Amount", kind: "money" },
  { key: "count", header: "Months", kind: "number" },
  { key: "on", header: "Paid on", kind: "date" },
  { key: "state", header: "Status", kind: "badge" },
  { key: "band", header: "Band", kind: "band" },
  { key: "doc", header: "Offer", kind: "view" },
];
const rows: DataRow[] = [
  { id: "1", name: "Asha, Rao", amount: 4406200, count: 12000, on: "2026-12-04", state: { label: "Paid", tone: "success" }, band: { band: "skilled", score: 7.25 }, doc: { label: "View offer", href: "/x", title: "Offer" } },
  { id: "2", name: "Ben", amount: 0, count: 3, on: null, state: { label: "Due", tone: "warning" }, band: { band: null, score: null }, doc: null },
];

test("a pop-up list exports the words the screen prints: ₹ with separators, the badge label, the band name", () => {
  assert.equal(dataCellText("money", 4406200), "₹44,062");
  assert.equal(dataCellText("money", 0), "₹0");
  assert.equal(dataCellText("usd", 45000), "$450");
  assert.equal(dataCellText("number", 12000), "12,000");
  assert.equal(dataCellText("date", "2026-12-04"), "4 Dec 2026");
  assert.equal(dataCellText("badge", { label: "Paid", tone: "success" }), "Paid");
  assert.equal(dataCellText("band", { band: "skilled", score: 7.25 }), "Cappuccino 7.3");
  assert.equal(dataCellText("text", null), "");
});

test("the CSV has the shown columns in order, one row per row, and leaves document links out", () => {
  const cols = columns.map(dataCsvColumn).filter((c) => c !== null);
  assert.deepEqual(cols.map((c) => c.header), ["Candidate", "Amount", "Months", "Paid on", "Status", "Band"]);
  const lines = toCsv(rows, cols).replace("﻿", "").trim().split("\r\n");
  assert.equal(lines.length, 1 + rows.length);
  assert.ok(lines[1].startsWith('"Asha, Rao","₹44,062","12,000",4 Dec 2026,Paid,Cappuccino 7'));
  assert.ok(lines[2].startsWith("Ben,₹0,3,,Due,"));
});

test("hiding a column in the window drops it from the file", () => {
  const shown = columns.filter((c) => c.key !== "amount").map(dataCsvColumn).filter((c) => c !== null);
  assert.ok(!toCsv(rows, shown).includes("₹"));
});
