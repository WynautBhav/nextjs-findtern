import assert from "node:assert/strict";
import { test } from "node:test";

import { emails, renderEmail } from "../emails.ts";
import { cgpaEmails, cgpaEmployerEmails } from "../emails/cgpa.ts";
import { standingEmails } from "../emails/standing.ts";
import { applyOverride, overrideProblems, toOverride } from "./core.ts";
import { allowedPlaceholders, mailTemplate, mailTemplates } from "./registry.ts";
import { renderMail } from "./send.ts";

const baseKey = (k: string) => k.replace(/\[.*\]$/, "");

test("every email builder is in Admin › Mails, once per wording, with something to edit", () => {
  const list = mailTemplates();
  const keys = list.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length, "duplicate template keys");
  const listed = new Set(keys.map(baseKey));
  const builders = [
    ...Object.keys(emails),
    ...Object.keys(standingEmails).map((k) => `standing.${k}`),
    ...Object.keys(cgpaEmails).map((k) => `cgpa.${k}`),
    ...Object.keys(cgpaEmployerEmails).map((k) => `cgpaEmployer.${k}`),
    "driveCode", "driveInvite", "adminNudge", "accountNotice", "accountExists", "offerExpiredUnpaid", "offerExpiredNoReply",
    ...["online", "offer", "interview", "meeting", "meeting_reminder", "open_to_work"].map((k) => `collegeNudge.${k}`),
  ];
  assert.deepEqual(builders.filter((b) => !listed.has(b)), [], "emails missing from the Mails tab");
  for (const t of list) {
    assert.ok(Object.keys(t.fields).length - t.locked.length > 0, `${t.key} has nothing editable`);
    assert.ok(renderEmail(t.sample).html.includes("<html"), `${t.key} does not render`);
  }
  assert.ok(list.length >= 20);
});

test("a saved edit reaches the real send, filled with that send's values", async () => {
  const t = mailTemplate("proposalDecision[accepted]")!;
  const edit = { subject: "{{candidate}} said yes to {{role}}!", "lines.0": t.fields["lines.0"] };
  assert.deepEqual(overrideProblems(edit, t.fields, t.locked, allowedPlaceholders(t)), []);
  const saved = toOverride(edit, t.fields);
  assert.deepEqual(Object.keys(saved), ["subject"], "unchanged fields are not stored");
  const real = emails.proposalDecision({ employerName: "Meera", candidate: "R.K.", role: "Data intern", accepted: true, proposalId: "p9" });
  assert.equal(applyOverride(real, saved).subject, "R.K. said yes to Data intern!");
  // The declined email is another wording: the edit does not leak into it.
  const declined = emails.proposalDecision({ employerName: "Meera", candidate: "R.K.", role: "Data intern", accepted: false, proposalId: "p9" });
  const map = new Map([["proposalDecision[accepted]", saved]]);
  assert.equal((await renderMail(real, async () => map)).subject, "R.K. said yes to Data intern!");
  assert.equal((await renderMail(declined, async () => map)).subject, declined.subject);
});

test("an edit written on an older default, or with an unknown placeholder, falls back to the default", () => {
  const real = emails.hireConfirmed({ internName: "Asha", companyName: "Acme", role: "Designer" });
  const stale = { subject: { base: "An old default {{role}}", text: "New words {{role}}" } };
  assert.equal(applyOverride(real, stale).subject, real.subject);
  const t = mailTemplate("hireConfirmed")!;
  const bad = { subject: { base: t.fields.subject, text: "Hi {{nickname}}" } };
  assert.equal(applyOverride(real, bad).subject, real.subject);
});

test("validation: no invented placeholders, no HTML, no locked or empty texts, closed braces", () => {
  const t = mailTemplate("paymentReminder[type=due,dueToday]") ?? mailTemplates().find((x) => x.key.startsWith("paymentReminder[") && x.key.includes("type=due"))!;
  const allowed = allowedPlaceholders(t);
  const p = (edit: Record<string, string>) => overrideProblems(edit, t.fields, t.locked, allowed).map((x) => x.error);
  assert.match(p({ subject: "x" })[0], /live dates or numbers/);
  assert.match(p({ greeting: "Hi {{nickname}}," })[0], /Unknown placeholder/);
  assert.match(p({ greeting: "Hi <b>{{name}}</b>" })[0], /Plain text/);
  assert.match(p({ greeting: "  " })[0], /Write some text/);
  assert.match(p({ greeting: "Hi {{name}" })[0], /not closed/);
  assert.match(p({ "lines.99": "x" })[0], /no such text/);
  assert.deepEqual(p({ greeting: "Hello {{name}}, quick one" }), []);
});

test("renderMail sends the saved words, escaped, and the default when saved words cannot be read", async () => {
  const real = emails.invoiceCopy({ employerName: "Meera", invoiceNumber: "INV-1", amount: "₹100" });
  const t = mailTemplate("invoiceCopy")!;
  const saved = new Map([["invoiceCopy", toOverride({ heading: "Invoice {{invoiceNumber}} & more" }, t.fields)]]);
  const out = await renderMail(real, async () => saved);
  assert.ok(out.html.includes("Invoice INV-1 &amp; more"));
  const fallback = await renderMail(real, async () => {
    throw new Error("db down");
  });
  assert.equal(fallback.subject, renderEmail(real).subject);
});

test("ids, links and codes never become placeholders", () => {
  const otp = mailTemplates().find((t) => t.key === "otp")!;
  assert.deepEqual(Object.keys(otp.vars), []);
  const nudge = mailTemplate("adminNudge")!;
  assert.ok(!("url" in nudge.vars));
});

test("an edit can only use details the default email already shows", () => {
  for (const t of mailTemplates()) {
    const used = new Set(Object.values(t.fields).flatMap((f) => [...f.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])));
    assert.deepEqual(Object.keys(t.vars).filter((v) => !used.has(v)), [], t.key);
  }
});

test("a one-word lowercase value (a role like 'developer') still takes saved words", async () => {
  const t = mailTemplate("proposalDecision[accepted]")!;
  const saved = new Map([[t.key, toOverride({ subject: "Yes for {{role}}" }, t.fields)]]);
  const real = emails.proposalDecision({ employerName: "Meera", candidate: "R.K.", role: "developer", accepted: true, proposalId: "p9" });
  assert.equal((await renderMail(real, async () => saved)).subject, "Yes for developer");
});
