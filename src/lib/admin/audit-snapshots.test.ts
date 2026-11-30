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

test("a deleted in-app report is logged as the text staff saw: no header lines, no system ids", () => {
  const message = "kind: report\nuserType: employer\nuserId: a453151f-5769-46fd-958e-9993930113e2\npageUrl: /employer/projects/b5c679ee-1193-4c61-9c92-02b415dc0e62\ntopic: takedown\nmessage:\nProject: interns (b5c679ee-1193-4c61-9c92-02b415dc0e62)\nCompany: Amazon (a453151f-5769-46fd-958e-9993930113e2)\nplease restore it";
  const s = messageSnapshot({ firstName: "Amazon", lastName: "HR", email: "hr@amazon.example", queryType: "hiring", subject: "Takedown: interns", message, createdAt: null });
  assert.equal(s.excerpt, "Project: interns Company: Amazon please restore it");
  const typed = messageSnapshot({ firstName: "R", lastName: "S", email: "r@s.t", queryType: "intern", subject: null, message: "My order ID: 3f2b1c9d-1111-4abc-9def-123456789abc failed", createdAt: null });
  assert.equal(typed.excerpt, "My order ID: 3f2b1c9d-1111-4abc-9def-123456789abc failed");
});

test("a row snapshot keeps readable values, trims long text and drops ids, empties and nested objects", () => {
  const out = rowSnapshot({ id: "r1", title: "T", body: "z".repeat(400), n: 0, on: false, when: new Date("2026-01-02T00:00:00Z"), none: null, blank: "", nested: { a: 1 }, tags: ["a", "b"] });
  assert.deepEqual(Object.keys(out), ["title", "body", "n", "on", "when", "tags"]);
  assert.equal(String(out.body).length, 200);
  assert.equal(out.when, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(rowSnapshot({ a: "x", b: "y" }, ["b"]), { a: "x" });
  assert.deepEqual(rowSnapshot({ name: "Acme", logo: "data:image/png;base64,AAAA" }), { name: "Acme" });
});

test("a link is logged as host plus the last 4 characters of its id, never the path, query or fragment", () => {
  assert.equal(linkForAudit("https://meet.google.com/abc-defg-hij?authuser=0#x"), "meet.google.com…-hij");
  assert.equal(linkForAudit("https://app.incruiter.com/i/9?token=SECRET"), "app.incruiter.com…9");
  // A Drive "anyone with the link" path is the access key: only the last 4 characters of the file id may be kept.
  assert.equal(linkForAudit("https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view?usp=sharing"), "drive.google.com…2345");
  assert.equal(linkForAudit("https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345"), "drive.google.com…2345");
  for (const l of ["https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view", "https://app.incruiter.com/i/9?token=SECRET"]) {
    const out = linkForAudit(l) ?? "";
    assert.ok(!out.includes("/") && !out.includes("SECRET") && !out.includes("1AbCdEf"), out);
  }
  assert.equal(linkForAudit("https://example.com/"), "example.com");
  assert.equal(linkForAudit(""), null);
  assert.equal(linkForAudit(null), null);
  assert.equal(linkForAudit("not a url"), "not a url");
});

test("snapshots are capped so a bulk delete cannot write a huge row", () => {
  assert.equal(SNAPSHOT_MAX_ITEMS, 50);
});
