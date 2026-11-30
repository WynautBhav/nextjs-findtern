import { test } from "node:test";
import assert from "node:assert/strict";

import { NAV_SECTIONS, allowedSection, sectionAt } from "./nav-sections.ts";
import { allows, requiredPermissions } from "./permissions.ts";

const can = (perms: string[]) => (href: string) => allows(perms, requiredPermissions(href));

test("each old address opens its section with its own view active", () => {
  const cases: [string, string, string][] = [
    ["/admin/cgpa-verifications", "reviews", "/admin/cgpa-verifications"],
    ["/admin/meeting-reviews", "reviews", "/admin/meeting-reviews"],
    ["/admin/companies", "companies", "/admin/companies"],
    ["/admin/projects", "companies", "/admin/projects"],
    ["/admin/cms", "cms", "/admin/cms"],
    ["/admin/settings", "cms", "/admin/settings"],
    ["/admin/cms/terms", "cms", "legal"],
    ["/admin/companies/terms", "cms", "legal"],
    ["/admin/interns/terms", "cms", "legal"],
    ["/admin/interns/non-disclosure", "cms", "legal"],
    ["/admin/messages", "messages", "/admin/messages"],
    ["/admin/notifications", "messages", "/admin/notifications"],
    ["/admin/notification-history", "messages", "/admin/notification-history"],
    ["/admin/roles", "settings", "/admin/roles"],
    ["/admin/audit-log", "settings", "/admin/audit-log"],
  ];
  for (const [path, section, view] of cases) {
    const hit = sectionAt(NAV_SECTIONS, path);
    assert.equal(hit?.section.key, section, path);
    assert.equal(hit?.view.key, view, path);
  }
});

test("record pages and unrelated pages get no toggle", () => {
  for (const path of ["/admin/companies/abc", "/admin/projects/p1", "/admin/interns", "/admin/interns/x", "/admin/dashboard", "/admin/messages/1"]) {
    assert.equal(sectionAt(NAV_SECTIONS, path), null, path);
  }
});

test("super admin sees every view; links start at the first", () => {
  for (const s of NAV_SECTIONS) {
    const a = allowedSection(s, can(["*"]));
    assert.equal(a?.views.length, s.views.length, s.key);
    assert.equal(a?.href, s.views[0].paths[0], s.key);
  }
});

test("a role sees only the views it may open, and links to the first of those", () => {
  const cms = NAV_SECTIONS.find((s) => s.key === "cms")!;
  // cms:read opens content, pricing and the website terms, so all three views.
  assert.equal(allowedSection(cms, can(["cms:read"]))?.views.length, 3);
  // interns:read alone opens only the intern legal texts (they take cms:read or interns:read).
  const internOnly = allowedSection(cms, can(["interns:read"]));
  assert.deepEqual(internOnly?.views.map((v) => v.key), ["legal"]);
  // The legal view then links to a legal text this role can open, not the website terms.
  assert.equal(internOnly?.href, "/admin/interns/terms");
  assert.equal(internOnly?.views[0].href, "/admin/interns/terms");

  const msgs = NAV_SECTIONS.find((s) => s.key === "messages")!;
  const notifier = allowedSection(msgs, can(["notifications:read"]));
  assert.deepEqual(notifier?.views.map((v) => v.key), ["/admin/notifications", "/admin/notification-history"]);
  assert.equal(notifier?.href, "/admin/notifications");

  const reviews = NAV_SECTIONS.find((s) => s.key === "reviews")!;
  assert.deepEqual(allowedSection(reviews, can(["companies:read"]))?.views.map((v) => v.key), ["/admin/meeting-reviews"]);
  assert.equal(allowedSection(NAV_SECTIONS.find((s) => s.key === "settings")!, can(["interns:read"])), null);
});
