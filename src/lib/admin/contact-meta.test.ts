import assert from "node:assert/strict";
import { test } from "node:test";

import { CONTACT_TYPES } from "../contact-types.ts";
import {
  cleanContactBody,
  cleanPageUrl,
  contactQueryTypeLabel,
  contactRoleOf,
  filesInText,
  formatSupportMessage,
  parseContactMessage,
  shortPageUrl,
  QUERY_TYPE_LABEL,
  QUERY_TYPE_VALUES,
  ROLE_RULES,
  safeFileHref,
} from "./contact-meta.ts";

test("legacy support report: header, body, video and attachments", () => {
  const text = [
    "kind: report",
    "userType: employer",
    "userId: emp-1",
    "pageUrl: https://findtern.in/employer/dashboard",
    "message:",
    "The cart is empty",
    "after I pay",
    "video: /uploads/support/v1.mp4",
    "attachments: /uploads/support/a.png, /uploads/support/b.jpg",
  ].join("\n");
  const m = parseContactMessage(text, "hiring");
  assert.equal(m.kind, "report");
  assert.equal(m.role, "employer");
  assert.equal(m.userId, "emp-1");
  assert.equal(m.pageUrl, "https://findtern.in/employer/dashboard");
  assert.equal(m.body, "The cart is empty\nafter I pay");
  assert.deepEqual(
    m.files.map((f) => [f.href, f.type]),
    [
      ["/uploads/support/v1.mp4", "video"],
      ["/uploads/support/a.png", "image"],
      ["/uploads/support/b.jpg", "image"],
    ],
  );
});

test("website contact form: no header, role from query type, body untouched", () => {
  const m = parseContactMessage("Hello: I want to hire 3 interns.\nThanks", "hiring");
  assert.equal(m.kind, null);
  assert.equal(m.role, "employer");
  assert.equal(m.body, "Hello: I want to hire 3 interns.\nThanks");
  assert.deepEqual(m.files, []);
  assert.equal(parseContactMessage("Hi", "intern").role, "intern");
  assert.equal(parseContactMessage("Hi", "general").role, null);
});

test("first new-app rows: 'Attachment:' line becomes a file", () => {
  const m = parseContactMessage("Broken button\n\nAttachment: /api/admin/support-file/abc_123.webp", "intern");
  assert.equal(m.body, "Broken button");
  assert.deepEqual(m.files, [{ href: "/api/admin/support-file/abc_123.webp", name: "abc_123.webp", type: "image" }]);
});

test("upload URLs in the body are linked (legacy extractUploadUrlsFromText)", () => {
  const m = parseContactMessage("See https://findtern.in/uploads/support/x.pdf, and uploads/support/y.png.", null);
  assert.deepEqual(
    m.files.map((f) => f.href),
    ["/uploads/support/x.pdf", "/uploads/support/y.png"],
  );
});

test("only the two access-checked routes are ever linked", () => {
  assert.equal(safeFileHref("javascript:alert(1)"), null);
  assert.equal(safeFileHref("https://evil.example/x.png"), null);
  assert.equal(safeFileHref("/uploads/../etc/passwd"), null);
  assert.equal(safeFileHref("/api/admin/support-file/a/b"), null);
  assert.equal(safeFileHref("/uploads/support/a.png)"), "/uploads/support/a.png");
  assert.deepEqual(filesInText("nothing here http://x.com/page"), []);
});

test("writer produces what the reader (and legacy) parse", () => {
  const text = formatSupportMessage({
    kind: "report",
    userType: "intern",
    userId: "u1",
    pageUrl: "https://findtern.in/intern/home",
    topic: "bug",
    message: "  It crashed  ",
    video: "/api/admin/support-file/v.mp4",
    attachments: ["/api/admin/support-file/a.webp", "/api/admin/support-file/b.png"],
  });
  assert.ok(text.startsWith("kind: report\nuserType: intern\nuserId: u1\npageUrl: https://findtern.in/intern/home\ntopic: bug\nmessage:\nIt crashed\n"));
  const m = parseContactMessage(text, "intern");
  assert.equal(m.kind, "report");
  assert.equal(m.topic, "bug");
  assert.equal(m.body, "It crashed");
  assert.equal(m.files.length, 3);
  assert.equal(m.files[0].type, "video");
});

test("page URL: http(s) or site path only", () => {
  assert.equal(cleanPageUrl("javascript:alert(1)"), null);
  assert.equal(cleanPageUrl("//evil.example"), null);
  assert.equal(cleanPageUrl("/intern/home?x=1"), "/intern/home?x=1");
  assert.equal(cleanPageUrl("https://findtern.in/a"), "https://findtern.in/a");
  assert.equal(cleanPageUrl(""), null);
});

test("role: intern, employer, college and none, from the query type", () => {
  assert.equal(contactRoleOf(null, "intern"), "intern");
  assert.equal(contactRoleOf(null, "hiring"), "employer");
  assert.equal(contactRoleOf(null, "employer"), "employer");
  assert.equal(contactRoleOf(null, "college"), "college");
  assert.equal(contactRoleOf(null, " College "), "college");
  assert.equal(contactRoleOf(null, "general"), null);
  assert.equal(contactRoleOf(null, null), null);
  assert.equal(parseContactMessage("We run a placement cell", "college").role, "college");
});

test("role: the userType header wins and blocks the query type", () => {
  assert.equal(contactRoleOf("college", "general"), "college");
  assert.equal(contactRoleOf("Intern", "hiring"), "intern");
  // A header we do not know (admin) must not fall back to the query type, as the SQL filter requires no header for that.
  assert.equal(contactRoleOf("admin", "hiring"), null);
  const m = parseContactMessage("kind: feedback\nuserType: college\nmessage:\nHello", "general");
  assert.equal(m.role, "college");
  assert.equal(parseContactMessage("kind: report\nuserType: admin\nmessage:\nHi", "hiring").role, null);
});

test("role rules: every rule resolves back to its own role (the page SQL is built from the same rules)", () => {
  for (const [role, rule] of Object.entries(ROLE_RULES)) {
    assert.equal(contactRoleOf(rule.header, null), role);
    for (const q of rule.queryTypes) assert.equal(contactRoleOf(null, q), role);
  }
  const all = Object.values(ROLE_RULES).flatMap((r) => r.queryTypes);
  assert.equal(new Set(all).size, all.length, "a query type belongs to one role");
  assert.ok(!ROLE_RULES.intern.queryTypes.includes("college"), "college messages are not candidate messages");
});

test("query type label: the form's own labels, raw when unknown, none for in-app kinds", () => {
  assert.deepEqual(Object.keys(QUERY_TYPE_LABEL), [...CONTACT_TYPES]);
  assert.equal(contactQueryTypeLabel("general", null), "General question");
  assert.equal(contactQueryTypeLabel("hiring", null), "Hiring an intern");
  assert.equal(contactQueryTypeLabel("intern", "website"), "Looking for an internship");
  assert.equal(contactQueryTypeLabel("college", null), "College partnership");
  assert.equal(contactQueryTypeLabel("employer", null), "Hiring an intern");
  assert.equal(contactQueryTypeLabel("frozen_hire", null), "frozen_hire");
  assert.equal(contactQueryTypeLabel("hiring", "report"), null);
  assert.equal(contactQueryTypeLabel("intern", "feedback"), null);
  assert.equal(contactQueryTypeLabel("  ", null), null);
  assert.equal(contactQueryTypeLabel(null, null), null);
});

test("query type filter values: each type matches itself, hiring also the legacy employer", () => {
  assert.deepEqual(QUERY_TYPE_VALUES.hiring, ["hiring", "employer"]);
  assert.deepEqual(QUERY_TYPE_VALUES.college, ["college"]);
  for (const type of CONTACT_TYPES) for (const v of QUERY_TYPE_VALUES[type]) assert.equal(contactQueryTypeLabel(v, null), QUERY_TYPE_LABEL[type]);
});

const OFFER_SAMPLE =
  "employer: Kesar & Co. Home (7b4e4549-8888-4fb9-97e1-add4b4c7a936)\ncandidate: Kunal Trivedi (e5f6bdee-a321-4136-92ff-2030be6ca672)\ncandidateEmail: qa.narmada.s06@example.edu\nproposal: f9503b05-2547-4a16-b72a-b88679513b96\njobTitle: dvsd\njobMode: remote\ntimezone: Asia/Kolkata\nshift: 09:00 - 18:00\nannualCtc: INR 6000000\ncampusDrive: 0daeb2d0-b2ef-496f-bb76-7b9bac25175b (hiring fee 1%)\nofferLetter: https://findtern.vercel.app/api/proposals/f9503b05-2547-4a16-b72a-b88679513b96/offer-letter";

test("an offer message loses its ids, keeps its facts, and offers the letter as a link", () => {
  const c = cleanContactBody(parseContactMessage(OFFER_SAMPLE, "hiring").body);
  assert.equal(
    c.text,
    "employer: Kesar & Co. Home\ncandidate: Kunal Trivedi\ncandidateEmail: qa.narmada.s06@example.edu\njobTitle: dvsd\njobMode: remote\ntimezone: Asia/Kolkata\nshift: 09:00 - 18:00\nannualCtc: INR 6000000\nCampus drive: hiring fee 1%",
  );
  assert.deepEqual(c.links, [{ label: "Offer letter", href: "/api/proposals/f9503b05-2547-4a16-b72a-b88679513b96/offer-letter" }]);
  assert.doesNotMatch(c.text, /[0-9a-f]{8}-[0-9a-f]{4}/);
});

test("an in-app report body loses the ids after names and keeps the rest", () => {
  const report =
    "kind: report\nuserType: employer\nuserId: a453151f-5769-46fd-958e-9993930113e2\npageUrl: /employer/projects/b5c679ee-1193-4c61-9c92-02b415dc0e62\ntopic: takedown\nmessage:\nProject: interns (b5c679ee-1193-4c61-9c92-02b415dc0e62)\nCompany: Amazon (a453151f-5769-46fd-958e-9993930113e2)\nReason on record: my choice";
  const meta = parseContactMessage(report, null);
  assert.equal(cleanContactBody(meta.body, meta.kind).text, "Project: interns\nCompany: Amazon\nReason on record: my choice");
  assert.deepEqual(cleanContactBody(meta.body, meta.kind).links, []);
  // Sender linking reads the parsed id, which the display cleaner never touches.
  assert.equal(meta.userId, "a453151f-5769-46fd-958e-9993930113e2");
  assert.match(meta.body, /b5c679ee-1193-4c61-9c92-02b415dc0e62/);
});

test("the cleaner leaves plain text alone, and never turns an unsafe link into a href", () => {
  assert.equal(cleanContactBody("Hi, my id is not here (thanks)").text, "Hi, my id is not here (thanks)");
  assert.equal(cleanContactBody("").text, "");
  for (const bad of ["offerLetter: javascript:alert(1)", "offerLetter: /api/proposals/../x/offer-letter"]) {
    assert.deepEqual(cleanContactBody(bad).links, [], bad);
    assert.equal(cleanContactBody(bad).text, bad, "an unusable link stays as text");
  }
});

test("the offer-letter link keeps only the path, so another host in the text can never be the destination", () => {
  const c = cleanContactBody("offerLetter: https://evil.example/api/proposals/f9503b05-2547-4a16-b72a-b88679513b96/offer-letter", "report");
  assert.deepEqual(c.links, [{ label: "Offer letter", href: "/api/proposals/f9503b05-2547-4a16-b72a-b88679513b96/offer-letter" }]);
});

test("a page URL shows without uuid segments", () => {
  assert.equal(shortPageUrl("/employer/projects/b5c679ee-1193-4c61-9c92-02b415dc0e62"), "/employer/projects/\u2026");
  assert.equal(shortPageUrl("https://findtern.in/admin/interns/e5f6bdee-a321-4136-92ff-2030be6ca672?tab=x"), "https://findtern.in/admin/interns/\u2026?tab=x");
  assert.equal(shortPageUrl("/contact"), "/contact");
});

test("a website contact message keeps every id and bracket the person typed", () => {
  const id = "f9503b05-2547-4a16-b72a-b88679513b96";
  for (const typed of [`Order ID: ${id}`, `Ref (${id})`, `Company: Acme (${id})`, `Hi\nOrder ID: ${id}\nRef (${id})`]) {
    assert.equal(cleanContactBody(typed).text, typed);
    assert.equal(cleanContactBody(typed, "website").text, typed);
  }
  // Even inside a system report, a line the app does not write is the person's own text.
  const rep = parseContactMessage(`kind: report\nuserType: employer\nmessage:\nOrder ID: ${id}\nProject: p (${id})`, null);
  assert.equal(cleanContactBody(rep.body, rep.kind).text, `Order ID: ${id}\nProject: p`);
});
