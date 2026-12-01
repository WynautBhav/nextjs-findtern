import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { allows, requiredPermissions } from "../admin/permissions.ts";

/**
 * Access control for the routes that move money to an intern: Mark paid (PATCH /api/admin/payouts/[id]), the manual log
 * (POST /api/admin/billing/stipends) and the internship picker behind it. The handlers run SQL, so this checks the proxy
 * permission rule (behaviour) and the order of the checks in the source (structure).
 */
const API = join(import.meta.dirname, "../../app/api/admin");
const read = (p: string) => readFileSync(join(API, p), "utf8");
const patch = read("payouts/[id]/route.ts");
const log = read("billing/stipends/route.ts");
const edit = read("billing/stipends/[id]/route.ts");
const picker = read("billing/candidates/route.ts");

test("every money write needs transactions:write: a read-only admin and a non-finance role are refused", () => {
  const readOnly = ["transactions:read", "dashboard:read"];
  const other = ["interns:read", "interns:write"];
  for (const [method, path] of [["PATCH", "/api/admin/payouts/p1"], ["POST", "/api/admin/billing/stipends"], ["PATCH", "/api/admin/billing/stipends/p1"]] as const) {
    assert.deepEqual(requiredPermissions(path, method), ["transactions:write"], `${method} ${path}`);
    assert.equal(allows(readOnly, requiredPermissions(path, method)), false, `read-only on ${method} ${path}`);
    assert.equal(allows(other, requiredPermissions(path, method)), false, `non-finance on ${method} ${path}`);
    assert.equal(allows(["transactions:write"], requiredPermissions(path, method)), true);
  }
  assert.equal(allows(["transactions:read"], requiredPermissions("/api/admin/billing/candidates", "GET")), true, "the picker is a read");
});

test("each handler is admin-only and CSRF-checked before it reads the body", () => {
  for (const src of [patch, log, edit, picker]) {
    const guard = src.indexOf('requireMutation({ req, roles: ["admin"] })');
    assert.ok(guard > 0, "admin-only guard present");
    assert.ok(guard < src.indexOf("req.json()") || !src.includes("req.json()"), "guard before the body is read");
    assert.match(src, /if \(!guard\.ok\) return guard\.response;/);
  }
});

test("Mark paid: refused states are decided before any write, the update is conditional on the status read, and the audit row is in the same transaction", () => {
  assert.ok(patch.indexOf("payoutTransitionProblem(") > 0);
  assert.ok(patch.indexOf("payoutTransitionProblem(") < patch.indexOf("db.transaction("), "409 before the transaction");
  assert.ok(patch.indexOf("markPaidAt(") < patch.indexOf("db.transaction("), "future time refused before the transaction");
  assert.match(patch, /eq\(schema\.internPayouts\.status, existing\.status\)/, "two admins cannot both mark it");
  assert.match(patch, /recordAdminAudit\(tx,[\s\S]*strict: true/);
  assert.match(patch, /status: 409/);
});

test("the manual log: bonus rows are tied to the candidate's own hired internship, once, under a lock, with a strict audit", () => {
  assert.match(log, /withLock\(/);
  assert.match(log, /eq\(schema\.proposals\.internId, body\.internId\)/, "no bonus on someone else's internship");
  assert.match(log, /isHiredProposal\(hire\)/);
  assert.match(log, /A completion bonus is already recorded/);
  assert.match(log, /recordAdminAudit\([\s\S]*strict: true/);
  assert.ok(log.indexOf("paidOnProblem(") < log.indexOf("withLock("), "future time refused before the lock");
  assert.match(edit, /recordAdminAudit\([\s\S]*strict: true/);
  assert.match(edit, /status: 400/);
});

test("the internship picker only lists the asked candidate's own hired internships without a bonus row", () => {
  assert.match(picker, /eq\(p\.internId, forIntern\)/);
  assert.match(picker, /hiredWhere\("proposals"\)/);
  assert.match(picker, /isNull\(schema\.internPayouts\.id\)/);
});
