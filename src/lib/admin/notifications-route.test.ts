import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { isBatchId } from "./notification-batch.ts";

/**
 * Send and undo, traced through the REAL route handlers with the in-memory database (test-support/route-fakes.mjs).
 * Proves: a send stamps one server-made batch id on every row (a client-supplied one is overwritten) and returns and
 * audits it; undo only accepts a real batch id, reports how many it removed and how many had been read, and audits
 * `notification.unsend`. Cannot prove the SQL (the browser pass does).
 */
type Res = { status: number; body: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Send = { POST: (r: Request) => Promise<Res> };
type Undo = { DELETE: (r: Request, c: { params: Promise<{ batchId: string }> }) => Promise<Res> };

register("./test-support/route-hooks.mjs", import.meta.url);
const fakes = (await import("./test-support/route-fakes.mjs")) as unknown as { reset: () => void };
const send = (await import("../../app/api/admin/notifications/route.ts")) as unknown as Send;
const undo = (await import("../../app/api/admin/notifications/[batchId]/route.ts")) as unknown as Undo;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const F = () => (globalThis as any).__fake;
const post = (body: unknown) => send.POST(new Request("https://example.test/api/admin/notifications", { method: "POST", body: JSON.stringify(body) }));
const del = (batchId: string) =>
  undo.DELETE(new Request(`https://example.test/api/admin/notifications/${batchId}`, { method: "DELETE" }), { params: Promise.resolve({ batchId }) });
const ID = "3f1c2b4e-8a6d-4e0f-9b1a-2c3d4e5f6a7b";
/** The audit row: the insert whose value is not an array of notification rows. */
const auditRow = () => F().inserts.find((v: unknown) => !Array.isArray(v) && (v as { action?: string }).action);

test("a send stamps one batch id on every row, overwriting a client-supplied one, and returns and audits it", async () => {
  fakes.reset();
  F().queue = [[{ id: "u1" }, { id: "u2" }]]; // the active candidates found
  const res = await post({ interns: { all: false, ids: ["u1", "u2"] }, title: "Hi", message: "Hello", data: { adminBatchId: "forged", link: "/intern/proposals" } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(isBatchId(res.body.batchId));
  const rows = F().inserts[0] as { data: Record<string, unknown> }[];
  assert.equal(rows.length, 2);
  for (const r of rows) assert.deepEqual(r.data, { link: "/intern/proposals", adminBatchId: res.body.batchId });
  const audit = auditRow();
  assert.equal(audit.action, "notification.send");
  assert.equal(audit.meta.batchId, res.body.batchId);
});

test("two sends get two different batch ids", async () => {
  const ids = new Set<string>();
  for (let i = 0; i < 2; i++) {
    fakes.reset();
    F().queue = [[{ id: "u1" }]];
    ids.add((await post({ interns: { all: false, ids: ["u1"] }, title: "Hi", message: "Hello" })).body.batchId);
  }
  assert.equal(ids.size, 2);
});

test("undo removes the batch and says how many it removed and how many had already been read", async () => {
  fakes.reset();
  F().queue = [[
    { title: "Maintenance tonight", type: "maintenance", isRead: true },
    { title: "Maintenance tonight", type: "maintenance", isRead: false },
    { title: "Maintenance tonight", type: "maintenance", isRead: false },
  ]];
  const res = await del(ID);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, { ok: true, removed: 3, alreadyRead: 1 });
  const audit = auditRow();
  assert.equal(audit.action, "notification.unsend");
  assert.deepEqual(audit.meta, { batchId: ID, title: "Maintenance tonight", type: "maintenance", removed: 3, alreadyRead: 1 });
});

test("undo of a batch with nothing left is a 404, and a malformed id is a 400 that never reaches the database", async () => {
  fakes.reset();
  F().queue = [[]];
  assert.equal((await del(ID)).status, 404);
  assert.equal(auditRow(), undefined);

  fakes.reset();
  for (const bad of ["legacy", "", "' OR 1=1 --", ID.toUpperCase()]) {
    const res = await del(bad);
    assert.equal(res.status, 400, bad);
  }
  assert.equal(F().inserts.length, 0);
});
