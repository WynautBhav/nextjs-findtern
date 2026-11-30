// The compare page hands candidate objects to many children; none may ever receive the unredacted profile.
// A static guard (the page needs a database): the only assignment of `candidates` goes through redactForEmployer,
// and the page never reads contact fields. The redaction itself is covered in employer-candidates.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const page = readFileSync(join(process.cwd(), "src/app/employer/compare/page.tsx"), "utf8");

test("compare/page.tsx: candidates are the redacted profiles", () => {
  assert.match(page, /import \{[^}]*\bredactForEmployer\b[^}]*\} from "@\/lib\/employer-candidates"/);
  // Redacted first (photos are attached to that list while the offer relations load); `candidates` is only ever a filter of it.
  // Name and contact redaction first, then CGPA/percentage only with Findtern Pro.
  assert.match(page, /const redacted = profiles\.map\(\(p\) => withoutScoreUnlessPro\(redactForEmployer\(p, nameUnlocked\.has\(p\.id\)\), proActive\)\)/);
  assert.match(page, /candidates = redacted\.filter\(/);
  assert.equal((page.match(/\bcandidates = /g) ?? []).length, 1, "one assignment of candidates");
  assert.equal((page.match(/\bredacted\b/g) ?? []).length >= 3, true);
  // The raw profiles stay inside the block that builds them (declared, mapped to redacted, filtered to updated-at); only the updated-at map escapes.
  assert.equal((page.match(/\bprofiles\b/g) ?? []).length, 3, "profiles is not used outside the redacting block");
});

test("compare/page.tsx never reads contact fields off a candidate", () => {
  assert.doesNotMatch(page, /\bc\.(email|linkedinUrl|aiRecordingLink)\b/);
});

test("redactForEmployer strips contact fields, and the name until hire", async () => {
  const { redactForEmployer, toCandidateProfile } = await import("../employer-candidates.ts");
  const profile = toCandidateProfile({ id: "u1", firstName: "Asha", lastName: "Rao", email: "asha@example.com" } as never, null);
  const hidden = redactForEmployer(profile, false);
  assert.equal(hidden.email, "");
  assert.equal(hidden.fullName, "");
  const hired = redactForEmployer(profile, true);
  assert.equal(hired.email, "");
  assert.equal(hired.fullName, "Asha Rao");
});

test("the third-party AI report link reaches an employer only after the paid hire (B19)", async () => {
  const { redactForEmployer, toCandidateProfile, employerAiLinks } = await import("../employer-candidates.ts");
  const onboarding = { extraData: { aiFeedbackLink: "https://reports.test/r1", aiRecordingLink: "https://reports.test/v1" } };
  const profile = toCandidateProfile({ id: "u1", firstName: "Asha", lastName: "Rao", email: "a@example.com" } as never, onboarding as never);
  assert.equal(redactForEmployer(profile, false).aiFeedbackLink, null, "report link leaked before hire");
  assert.equal(redactForEmployer(profile, true).aiFeedbackLink, "https://reports.test/r1");
  const links = { feedbackLink: "https://reports.test/r1", recordingLink: "https://reports.test/v1" };
  assert.deepEqual(employerAiLinks(links, false), { feedbackLink: null, recordingLink: null });
  assert.deepEqual(employerAiLinks(links, true), links);
});

test("the employer profile page gates the AI links by the name unlock", () => {
  const page = readFileSync(join(import.meta.dirname, "../../app/employer/intern/[id]/page.tsx"), "utf8");
  assert.match(page, /employerAiLinks\(/);
});
