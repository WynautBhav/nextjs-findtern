import test from "node:test";
import assert from "node:assert/strict";

import { csvFilename } from "./csv.ts";

test("the download name uses the IST day, not UTC", () => {
  assert.equal(csvFilename("interns", new Date("2026-11-03T20:00:00Z")), "interns-2026-11-04.csv");
  assert.equal(csvFilename("interns", new Date("2026-11-04T10:00:00Z")), "interns-2026-11-04.csv");
});

test("a plain negative number stays a number; anything else starting with - or = is still neutralised", async () => {
  const { csvCell } = await import("./csv.ts");
  assert.equal(csvCell("-7000.00"), "-7000.00");
  assert.equal(csvCell(-12), "-12");
  assert.equal(csvCell("-1+2"), "'-1+2");
  assert.equal(csvCell("-cmd|' /C calc'!A0"), "'-cmd|' /C calc'!A0");
  assert.equal(csvCell("=1+1"), "'=1+1");
});

test("a phone number keeps its plus; a plus that carries anything executable is still neutralised", async () => {
  const { csvCell } = await import("./csv.ts");
  assert.equal(csvCell("+91 98765 43210"), "+91 98765 43210");
  assert.equal(csvCell("+1 (415) 555-0100"), "+1 (415) 555-0100");
  assert.equal(csvCell("+1+1"), "'+1+1");
  assert.equal(csvCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
});

test("a signed amount and the lone dash print as the screen does; a formula still does not", async () => {
  const { csvCell } = await import("./csv.ts");
  assert.equal(csvCell("+₹80,000"), '"+₹80,000"');
  assert.equal(csvCell("-$12.50"), "-$12.50");
  assert.equal(csvCell("-"), "-");
  assert.equal(csvCell("+₹1+2"), "'+₹1+2");
  assert.equal(csvCell("-2+3"), "'-2+3");
});
