import assert from "node:assert/strict";
import { test } from "node:test";

import { hiredCsvColumns, HIRED_KEYS, parseHireFilter } from "./hired.ts";
import { toCsv } from "../csv.ts";

test("the hired list's filters are read from the query and bad values are ignored", () => {
  assert.deepEqual(parseHireFilter({ hired: "ppo", hiredFrom: "2026-03-01", hiredTo: "2026-03-31", hq: " Asha ", hcollege: "c1" }), { type: "ppo", from: "2026-03-01", to: "2026-03-31", q: "Asha", college: "c1" });
  assert.deepEqual(parseHireFilter({ hired: "bogus", hiredFrom: "01/03/2026", hq: "x".repeat(200) }), { type: "", from: "", to: "", q: "x".repeat(80), college: "" });
  assert.ok(HIRED_KEYS.includes("hcollege") && HIRED_KEYS.includes("hired"));
});

test("the hired CSV has the table's columns, the hire's own currency to two places, and a blank where nothing was billed", () => {
  const row = (over: object) => ({ proposalId: "h", internId: "i", internName: "Asha K", collegeId: "c1", collegeName: "JKLU", companyId: "e", companyName: "Acme", hiredAt: "2026-03-05T06:00:00.000Z", type: "ppo" as const, status: "completed" as const, billed: { minor: 1_234_500, currency: "INR" } as { minor: number; currency: string } | null, ...over });
  const csv = toCsv([row({}), row({ type: "internship", status: "hired", collegeName: null, billed: null })], hiredCsvColumns);
  const lines = csv.replace("﻿", "").trim().split("\r\n");
  assert.equal(lines[0], "Intern,College,Company,Type,Status,Hire date,Amount billed,Currency");
  assert.equal(lines[1], "Asha K,JKLU,Acme,PPO,Completed,2026-03-05,12345.00,INR");
  assert.equal(lines[2], "Asha K,,Acme,Internship,Hired,2026-03-05,,");
});
