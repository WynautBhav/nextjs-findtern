import test from "node:test";
import assert from "node:assert/strict";

import { excerpt, linkForAudit, messageSnapshot, rowSnapshot, SNAPSHOT_MAX_ITEMS } from "./audit-snapshots.ts";

test("excerpt collapses whitespace and cuts at 200 characters", () => {
  assert.equal(excerpt("  hello \n  world "), "hello world");
  const out = excerpt("x".repeat(500));
  assert.equal(out.length, 200);
  assert.ok(out.endsWith("…"));
  assert.equal(excerpt(null), "");
});

test("a message snapshot names the sender and keeps a 200 character excerpt and the date", () => {
  const s = messageSnapshot({ firstName: "Asha", lastName: "Rao", email: "asha@x.test", queryType: "intern", subject: "Refund", message: "y".repeat(900), createdAt: new Date("2026-11-18T09:15:00Z") });
  assert.equal(s.sender, "Asha Rao <asha@x.test>");
  assert.equal(s.subject, "Refund");
  assert.equal(String(s.excerpt).length, 200);
  assert.equal(s.createdAt, "2026-11-18T09:15:00.000Z");
  assert.equal(messageSnapshot({ firstName: "A", lastName: "B", email: "a@b.c", subject: null, message: "m", createdAt: null }).createdAt, undefined);
});

test("a row snapshot keeps readable values, trims long text and drops ids, empties and nested objects", () => {
  const out = rowSnapshot({ id: "r1", title: "T", body: "z".repeat(400), n: 0, on: false, when: new Date("2026-01-02T00:00:00Z"), none: null, blank: "", nested: { a: 1 }, tags: ["a", "b"] });
  assert.deepEqual(Object.keys(out), ["title", "body", "n", "on", "when", "tags"]);
  assert.equal(String(out.body).length, 200);
  assert.equal(out.when, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(rowSnapshot({ a: "x", b: "y" }, ["b"]), { a: "x" });
  assert.deepEqual(rowSnapshot({ name: "Acme", logo: "data:image/png;base64,AAAA" }), { name: "Acme" });
});

test("a link is stored without its query or fragment, where tokens live", () => {
  assert.equal(linkForAudit("https://meet.google.com/abc-defg-hij?authuser=0#x"), "https://meet.google.com/abc-defg-hij");
  assert.equal(linkForAudit("https://app.incruiter.com/i/9?token=SECRET"), "https://app.incruiter.com/i/9");
  assert.equal(linkForAudit(""), null);
  assert.equal(linkForAudit(null), null);
  assert.equal(linkForAudit("not a url"), "not a url");
});

test("snapshots are capped so a bulk delete cannot write a huge row", () => {
  assert.equal(SNAPSHOT_MAX_ITEMS, 50);
});
