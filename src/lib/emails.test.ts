import assert from "node:assert/strict";
import test from "node:test";

import { driveCodeEmail, emails, renderEmail, type EmailContent } from "./emails.ts";

process.env.PUBLIC_ORIGIN = "http://localhost:3000";

// Owner rule (6 Nov 2026): an employer never sees what the intern is paid.
const PAY = /stipend|bonus|payout/i;
const EVIL = "<script>alert(1)</script>";

/** One call per template, every user-supplied string set to `n`. `employer` marks mail an employer receives. */
const samples = (n: string): [name: keyof typeof emails, content: EmailContent, employer: boolean][] => [
  ["proposalReceived", emails.proposalReceived({ internName: n, companyName: n, role: n, proposalId: "p1" }), false],
  ["proposalDecision", emails.proposalDecision({ employerName: n, candidate: n, role: n, accepted: true, proposalId: "p1" }), true],
  ["proposalDecision", emails.proposalDecision({ employerName: n, candidate: n, role: n, accepted: false, proposalId: "p1", fullTime: true }), true],
  ["unreadOffer", emails.unreadOffer({ name: n, url: "https://example.com/p", settingsUrl: "https://example.com/s" }), false],
  ["proposalWithdrawn", emails.proposalWithdrawn({ internName: n, role: n }), false],
  ["proposalClosed", emails.proposalClosed({ internName: n, role: n }), false],
  ["interviewInvitation", emails.interviewInvitation({ internName: n, companyName: n, project: n, slots: [n], timezone: n }), false],
  ["meetingScheduled", emails.meetingScheduled({ name: n, other: n, when: n, link: `https://meet.example.com/${n}`, forEmployer: true }), true],
  ["meetingScheduled", emails.meetingScheduled({ name: n, other: n, when: n, link: null, forEmployer: false }), false],
  ["interviewReminder", emails.interviewReminder({ name: n, pending: false, text: n, link: `https://meet.example.com/${n}` }), false],
  ["interviewReminder", emails.interviewReminder({ name: n, pending: true, text: n, link: null }), false],
  ["interviewLinkReady", emails.interviewLinkReady({ name: n, forEmployer: true }), true],
  ["aiInterviewLinkReady", emails.aiInterviewLinkReady({ name: n, link: `https://interview.example.com/${n}` }), false],
  ["interviewRescheduled", emails.interviewRescheduled({ name: n }), false],
  ["meetingProposed", emails.meetingProposed({ name: n, other: n, times: [n, n, n], zone: "IST", revised: true, project: n }), false],
  ["meetingConfirmed", emails.meetingConfirmed({ name: n, other: n, when: n, gateUrl: "https://example.com/meet/abc", forEmployer: true }), true],
  ["meetingCancelled", emails.meetingCancelled({ name: n, other: n, when: n, reason: n, byWho: n, forEmployer: false }), true],
  ["meetingExpired", emails.meetingExpired({ name: n, other: n, forEmployer: true }), true],
  ["timesheetSubmitted", emails.timesheetSubmitted({ employerName: n, candidate: n, period: n, timesheetId: "t1" }), true],
  ["employerPaymentReceived", emails.employerPaymentReceived({ employerName: n, role: n, amount: n }), true],
  ["invoiceCopy", emails.invoiceCopy({ employerName: n, invoiceNumber: "171126-01", amount: n }), true],
  ["invoiceSent", emails.invoiceSent({ name: n, invoiceNumber: "171126-01", amount: n }), true],
  ["payrollInvoiceIssued", emails.payrollInvoiceIssued({ employerName: n, invoiceNumber: "171126-01", month: n, amount: n, dueOn: n }), true],
  ...([0, 4] as const).map((daysOverdue) => ["payrollInvoiceReminder", emails.payrollInvoiceReminder({ employerName: n, invoiceNumber: "171126-01", month: n, amount: n, dueOn: n, daysOverdue }), true] as [keyof typeof emails, EmailContent, boolean]),
  ["hireConfirmed", emails.hireConfirmed({ internName: n, companyName: n, role: n }), false],
  ["activationPaid", emails.activationPaid({ internName: n, amount: n }), false],
  ["stipendTransferred", emails.stipendTransferred({ internName: n, role: n, amount: n }), false],
  ["completionBonusPaid", emails.completionBonusPaid({ internName: n, role: n, amount: n }), false],
  ["collegeSeatsPaid", emails.collegeSeatsPaid({ collegeName: n, seats: 5, amount: n, cap: 10 }), false],
  ["collegeLeaveRequested", emails.collegeLeaveRequested({ collegeName: n, studentName: n, reason: n }), false],
  ["collegeDriveEmployerExited", emails.collegeDriveEmployerExited({ collegeName: n, driveTitle: n, company: n, contact: n, exitedAt: new Date("2026-11-23T10:00:00Z"), summary: { shortlisted_candidate: 2 } }), false],
  ["collegePayoutRequested", emails.collegePayoutRequested({ collegeName: n, amount: n }), false],
  ["timesheetSurplusFound", emails.timesheetSurplusFound({ companyName: n, month: n, amount: n, hours: n }), false],
  ["collegePayoutPaid", emails.collegePayoutPaid({ collegeName: n, amount: n, referenceId: n }), false],
  ["collegePayoutRejected", emails.collegePayoutRejected({ collegeName: n, amount: n, reason: n }), false],
  ["fullTimeOfferReceived", emails.fullTimeOfferReceived({ internName: n, companyName: n, role: n, proposalId: "p2" }), false],
  ["fullTimeOfferAdminAlert", emails.fullTimeOfferAdminAlert({ companyName: n, employerId: "e1", internName: n, internId: "i1", internEmail: `${n}@example.com`, proposalId: "p2", jobTitle: n, jobMode: "hybrid", jobLocation: n, timezone: n, shiftFrom: "09:00", shiftTo: "18:00", ctcCurrency: "INR", annualCtc: 900000, offerLetterUrl: `https://example.com/${n}` }), false],
  ["fullTimeFeePaid", emails.fullTimeFeePaid({ employerName: n, candidate: n, role: n, ctc: n, amount: n }), true],
  ["otp", emails.otp({ otp: n, ttlMinutes: 10, forEmployer: false }), false],
  ["otp", emails.otp({ otp: n, ttlMinutes: 10, forEmployer: true }), true],
  ["passwordReset", emails.passwordReset({ url: `https://example.com/reset?token=${n}`, ttlMinutes: 30 }), false],
  ["proRenewalReminder", emails.proRenewalReminder({ name: n, endsOn: "8 Dec 2026", daysLeft: 7 }), true],
  ["proRenewalReminder", emails.proRenewalReminder({ name: n, endsOn: "8 Dec 2026", daysLeft: 30 }), true],
  ["proRenewalAdmin", emails.proRenewalAdmin({ company: n, endsOn: "8 Dec 2026", daysLeft: 1 }), false],
  ...(["upcoming", "due", "overdue"] as const).map(
    (type) => ["paymentReminder", emails.paymentReminder({ name: n, type, k: 2, amount: n, dueOn: n, intern: n }), true] as [keyof typeof emails, EmailContent, boolean],
  ),
];

test("every template is covered by these checks", () => {
  assert.deepEqual([...new Set(samples("Asha").map(([name]) => name))].sort(), Object.keys(emails).sort());
});

test("html escapes user input: a name with <script> never lands raw", () => {
  for (const [name, content] of samples(EVIL)) {
    const { html } = renderEmail(content);
    assert.doesNotMatch(html, /<script/i, name);
    assert.match(html, /&lt;script&gt;/, name);
  }
});

test("every template carries a preheader, in the html and not just the subject again", () => {
  for (const [name, content] of samples("Asha")) {
    assert.ok(content.preheader && content.preheader !== content.subject, `${name} needs its own preheader`);
    assert.ok(renderEmail(content).html.includes(content.preheader), name);
  }
});

test("the button url is in both the html and the plain text", () => {
  for (const [name, content] of samples("Asha")) {
    if (!content.cta) continue;
    const { html, text } = renderEmail(content);
    assert.ok(html.includes(`href="${content.cta.url}"`), `${name} html`);
    assert.ok(text.includes(content.cta.url), `${name} text`);
  }
});

test("the plain text is complete: heading, greeting, facts, code, signoff, footer", () => {
  for (const [name, content] of samples("Asha")) {
    const { text } = renderEmail(content);
    for (const part of [content.heading, content.greeting, ...content.lines, ...(content.bullets ?? []), ...(content.facts ?? []).map(([k, v]) => `${k}: ${v}`)]) {
      assert.ok(text.includes(part), `${name}: ${part}`);
    }
    if (content.code) assert.ok(text.includes(`Verification code: ${content.code.value}`), name);
    assert.match(text, /Best,\nTeam Findtern/, name);
    assert.match(text, /Contact: http:\/\/localhost:3000\/contact/, name);
  }
});

test("the otp email shows the code in its own panel with the expiry under it", () => {
  const { html } = renderEmail(emails.otp({ otp: "482913", ttlMinutes: 10, forEmployer: false }));
  assert.match(html, /class="code[^"]*"[^>]*>482913</);
  assert.ok(html.indexOf("482913") < html.indexOf("This code expires in 10 minutes"));
});

test("no email an employer receives mentions stipend, bonus or payout", () => {
  for (const [name, content, employer] of samples("Asha")) {
    if (!employer) continue;
    const { subject, text, html } = renderEmail(content);
    assert.doesNotMatch(`${subject}\n${text}\n${html}`, PAY, name);
  }
});

test("no exclamation-mark cheer in any subject, heading or text", () => {
  for (const [name, content] of samples("Asha")) {
    const { subject, text } = renderEmail(content);
    assert.doesNotMatch(`${subject}\n${text}`, /!/, name);
  }
});

test("unread offer fallback mail makes no claim about how long it was unread", () => {
  const urls = { url: "https://example.com/m", settingsUrl: "https://example.com/s" };
  for (const c of [
    emails.unreadOffer({ name: "A", ...urls }),
  ]) {
    const r = renderEmail(c);
    assert.ok(!/\b15\s*min|minutes/i.test(r.text + r.html), r.subject);
  }
});

test("production with PUBLIC_ORIGIN unset: building any template never throws (they run after the write has committed)", () => {
  const env = process.env as Record<string, string | undefined>; // NODE_ENV is read-only in its own typing
  const was = { origin: env.PUBLIC_ORIGIN, node: env.NODE_ENV };
  delete env.PUBLIC_ORIGIN;
  env.NODE_ENV = "production";
  try {
    let built: ReturnType<typeof samples> = [];
    assert.doesNotThrow(() => {
      built = samples("Asha");
    });
    assert.ok(built.length > 0);
    assert.doesNotThrow(() => driveCodeEmail({ name: "Asha", collegeName: "NIT", code: "ABCD-EFGH-JKLM", validUntil: new Date("2027-01-01") }));
    // No origin means no button, never a link to localhost; notify() then drops the mail inside its own try.
    for (const [name, content] of built) assert.doesNotMatch(content.cta?.url ?? "", /localhost/, name);
  } finally {
    if (was.origin === undefined) delete env.PUBLIC_ORIGIN;
    else env.PUBLIC_ORIGIN = was.origin;
    if (was.node === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = was.node;
  }
});

test("the notification-settings address in the unread offer mail is a link in the html and still a full URL in the text", () => {
  const settingsUrl = "https://example.com/intern/settings#notifications";
  for (const c of [
    emails.unreadOffer({ name: "A", url: "https://example.com/p", settingsUrl }),
  ]) {
    const { html, text } = renderEmail(c);
    assert.match(html, new RegExp(`<a [^>]*href="${settingsUrl}"[^>]*>notification settings</a>`));
    assert.ok(!html.includes(`settings: ${settingsUrl}`), "the raw address is not pasted into the html");
    assert.ok(text.includes(`notification settings: ${settingsUrl}`));
  }
});

test("the internal offer alert has one primary action: the offer letter", () => {
  const c = emails.fullTimeOfferAdminAlert({ companyName: "Acme", employerId: "e1", internName: "A", internId: "i1", proposalId: "p2", jobTitle: "Engineer", jobMode: "hybrid", timezone: "IST", shiftFrom: "09:00", shiftTo: "18:00", ctcCurrency: "INR", annualCtc: 900000, offerLetterUrl: "https://example.com/offer.pdf" });
  assert.deepEqual(c.cta, { label: "Open offer letter", url: "https://example.com/offer.pdf" });
  const { html, text } = renderEmail(c);
  assert.ok(html.includes('href="https://example.com/offer.pdf"'));
  assert.ok(text.includes("Open offer letter: https://example.com/offer.pdf"));
});

test("an unbroken long string wraps inside the card: every block that holds user text can break anywhere", () => {
  const n = "X".repeat(60);
  let checked = 0;
  for (const [name, content] of samples(n)) {
    const { html } = renderEmail(content);
    for (const m of html.matchAll(new RegExp(`<(h1|p|li|td)\\b([^>]*)>(?:<[^>]+>)*[^<]*${n}`, "g"))) {
      assert.match(m[2], /overflow-wrap:anywhere/, `${name}: <${m[1]}>`);
      checked++;
    }
  }
  assert.ok(checked > 20, `only ${checked} blocks checked`);
});

// Bug sheet 25 Nov: the cancel reason is optional and keeps its line breaks.
test("meetingCancelled: a blank reason reads 'No reason given'; a typed one keeps its line breaks, escaped", () => {
  const blank = renderEmail(emails.meetingCancelled({ name: "Asha", other: "Acme", reason: "", byWho: "Acme", forEmployer: false }));
  assert.match(blank.html, /No reason given/);
  assert.match(blank.text, /Reason: No reason given/);
  const typed = renderEmail(emails.meetingCancelled({ name: "Asha", other: "Acme", reason: "Exam clash.\n<b>Next week?</b>", byWho: "Acme", forEmployer: false }));
  assert.match(typed.html, /Exam clash\.<br>&lt;b&gt;Next week\?&lt;\/b&gt;/);
});

// Owner, 27 Nov: meeting links never go out by mail; Join is on Findtern, where the join is recorded.
test("interview emails carry no meeting link", () => {
  const link = "https://meet.example.com/abc-defg-hij";
  const mails = [emails.interviewReminder({ name: "A", pending: false, text: "Soon", link }), emails.interviewLinkReady({ name: "A", forEmployer: false })];
  for (const m of mails) assert.doesNotMatch(JSON.stringify(m), /meet\.example|meet\.google|\/meet\//);
});

test("the new-offer email promises no decline limit to a student who joined with a college code", () => {
  const base = { internName: "A", companyName: "B", role: "C", proposalId: "p1" };
  assert.match(JSON.stringify(emails.proposalReceived(base)), /turn down up to 2 offers/);
  const college = JSON.stringify(emails.proposalReceived({ ...base, noGuarantee: true }));
  assert.doesNotMatch(college, /up to 3|refund guarantee/);
  assert.match(college, /as many offers as you want/);
});
