import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { allows, requiredPermissions } from "../admin/permissions.ts";

// No route harness here, so pin the wiring (as drive-redeem-route.test.ts does) and test the permission rule itself.
const app = (p: string) => readFileSync(join(import.meta.dirname, "../../app", p), "utf8");
const route = app("api/admin/colleges/[id]/rollover/route.ts");
const orders = app("api/admin/colleges/[id]/drive-orders/route.ts");

test("rolling a balance over is an admin-only mutation with the money permission, checked before the body is read", () => {
  assert.match(route, /requireMutation\(\{ req, roles: \["admin"\] \}\)/);
  assert.doesNotMatch(route, /roles: \[[^\]]*"(college|employer|intern)"/);
  assert.match(route, /allows\(g\.session\.permissions, \["transactions:write"\]\)/);
  assert.ok(route.indexOf("requireMutation(") < route.indexOf("req.json()"), "the guard runs before the body is parsed");
  assert.ok(route.indexOf("transactions:write") < route.indexOf("req.json()"), "the permission runs before the body is parsed");
  assert.ok(route.indexOf("transactions:write") < route.indexOf("rollOver("), "the permission runs before anything is written");
});

test("the amount is the only thing taken from the request; the college is the URL's, a double submit needs its key", () => {
  assert.match(route, /bodySchema = z\.object\(\{ amountMinor: z\.number\(\) \}\)/);
  assert.match(route, /collegeId: id/);
  assert.doesNotMatch(route, /parsed\.data\.(collegeId|adminId|kind)|body\./);
  assert.match(route, /idempotency-key/);
});

test("accounts may roll a balance over; sales (companies:write) and read-only staff may not", () => {
  const path = "/api/admin/colleges/c1/rollover";
  assert.equal(allows(["transactions:read", "transactions:write"], requiredPermissions(path, "POST")), true);
  assert.equal(allows(["companies:read", "companies:write"], requiredPermissions(path, "POST")), false);
  assert.equal(allows(["transactions:read"], requiredPermissions(path, "POST")), false);
  assert.equal(allows(["companies:read"], requiredPermissions(path, "GET")), true);
});

test("an order's credit is never taken from the request: the old hand-typed credit is gone from the route", () => {
  assert.doesNotMatch(orders, /creditMinor/);
  const panel = app("admin/colleges/[id]/drive-orders-panel.tsx");
  assert.doesNotMatch(panel, /setCredit|Carried-over credit/);
});
