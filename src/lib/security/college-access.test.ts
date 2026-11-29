import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SESSION_SECRET ||= "test-session-secret-at-least-32-chars-long";

const {
  checkDriveLink,
  checkDriveAccess,
  collegeAdminMay,
  canCollegeAdminSee,
  isStudentEligible,
  membershipFor,
  driveWindow,
} = await import("../college/access.ts");
const { tpoProfile, canOpenArtifacts, driveDataOpen, redactUnverified } = await import("../college/serialize.ts");
const { generateDriveToken, hashDriveToken } = await import("../college/tokens.ts");
const { createSession, readSession } = await import("./session.ts");
const { canAccess } = await import("./guards.ts");

const NOW = new Date("2026-11-10T10:00:00Z").getTime();
const HOUR = 3600_000;

const { token, hash } = generateDriveToken();

const driveX = {
  id: "drive-x",
  collegeId: "college-x",
  startsAt: new Date(NOW - HOUR),
  endsAt: new Date(NOW + 24 * HOUR),
  revokedAt: null as Date | null,
  tokenHash: hash,
  eligibility: { minCgpa: 6, years: [3, 4] } as Record<string, unknown>,
  includeUserIds: [] as string[],
  excludeUserIds: [] as string[],
};

const employer = { uid: "emp-1", role: "employer" as const };

function student(over: Partial<Parameters<typeof isStudentEligible>[0]> = {}) {
  return {
    userId: "stu-1",
    collegeId: "college-x",
    status: "verified" as const,
    leftAt: null,
    year: 3,
    branch: "CSE",
    cgpa: 7.5,
    score: 7,
    ...over,
  };
}

// ── Drive links ─────────────────────────────────────────────────────────

test("tokens: 256-bit, only the hash is stored, hash is stable", () => {
  assert.ok(Buffer.from(token, "base64url").length >= 32);
  assert.equal(hashDriveToken(token), hash);
  assert.notEqual(hash, token);
  assert.notEqual(generateDriveToken().hash, hash);
});

test("valid link + signed-in employer inside the window is allowed", () => {
  assert.deepEqual(checkDriveLink({ drive: driveX, token, session: employer, collegeActive: true, now: NOW }), { ok: true });
});

test("signed-out visitor is sent to sign in, never shown students", () => {
  const r = checkDriveLink({ drive: driveX, token, session: null, collegeActive: true, now: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.reason, "sign_in");
});

test("only employers may enter a drive (intern, college admin, admin are refused)", () => {
  for (const role of ["intern", "college", "admin"] as const) {
    const r = checkDriveLink({ drive: driveX, token, session: { uid: "u", role }, collegeActive: true, now: NOW });
    assert.equal(r.ok, false, role);
    assert.equal(r.ok === false && r.reason, "not_employer");
  }
});

test("wrong token for this drive is refused (cross-college link)", () => {
  const other = generateDriveToken();
  const r = checkDriveLink({ drive: driveX, token: other.token, session: employer, collegeActive: true, now: NOW });
  assert.equal(r.ok === false && r.reason, "bad_token");
  assert.equal(checkDriveLink({ drive: driveX, token: "", session: employer, collegeActive: true, now: NOW }).ok, false);
});

test("expired, not-yet-open and revoked links are refused", () => {
  assert.equal(checkDriveLink({ drive: driveX, token, session: employer, collegeActive: true, now: NOW + 25 * HOUR }).ok, false);
  assert.equal(checkDriveLink({ drive: driveX, token, session: employer, collegeActive: true, now: NOW - 2 * HOUR }).ok, false);
  const revoked = { ...driveX, revokedAt: new Date(NOW - 1000) };
  const r = checkDriveLink({ drive: revoked, token, session: employer, collegeActive: true, now: NOW });
  assert.equal(r.ok === false && r.reason, "revoked");
});

test("driveWindow reports the state the landing page shows", () => {
  assert.equal(driveWindow(driveX, NOW), "live");
  assert.equal(driveWindow(driveX, NOW - 2 * HOUR), "upcoming");
  assert.equal(driveWindow(driveX, NOW + 25 * HOUR), "ended");
  assert.equal(driveWindow({ ...driveX, revokedAt: new Date(NOW) }, NOW), "revoked");
});

// ── After the link: every drive API call ───────────────────────────────

test("drive API needs a joined employer, a live window and no revocation", () => {
  assert.deepEqual(checkDriveAccess({ drive: driveX, session: employer, joined: true, collegeActive: true, now: NOW }), { ok: true });
  assert.equal(checkDriveAccess({ drive: driveX, session: employer, joined: false, collegeActive: true, now: NOW }).ok, false);
  assert.equal(checkDriveAccess({ drive: driveX, session: employer, joined: true, collegeActive: true, now: NOW + 25 * HOUR }).ok, false);
  assert.equal(
    checkDriveAccess({ drive: { ...driveX, revokedAt: new Date(NOW) }, session: employer, joined: true, collegeActive: true, now: NOW }).ok,
    false,
  );
  assert.equal(checkDriveAccess({ drive: driveX, session: null, joined: true, collegeActive: true, now: NOW }).ok, false);
});

// ── Which students an employer sees ────────────────────────────────────

test("eligible: verified member of this college meeting the cutoffs", () => {
  assert.equal(isStudentEligible(student(), driveX), true);
});

test("cross-college: a student of another college is never eligible, even if included", () => {
  assert.equal(isStudentEligible(student({ collegeId: "college-y" }), driveX), false);
  const including = { ...driveX, includeUserIds: ["stu-1"] };
  assert.equal(isStudentEligible(student({ collegeId: "college-y" }), including), false);
});

test("unverified (claimed) student is hidden unless the college hand-includes them", () => {
  assert.equal(isStudentEligible(student({ status: "claimed" }), driveX), false);
  assert.equal(isStudentEligible(student({ status: "claimed" }), { ...driveX, includeUserIds: ["stu-1"] }), true);
});

test("a student who left is hidden even if included; there is no consent step to opt out of", () => {
  const inc = { ...driveX, includeUserIds: ["stu-1"] };
  assert.equal(isStudentEligible(student({ leftAt: new Date(NOW) }), inc), false);
  assert.equal(isStudentEligible(student(), inc), true);
});

test("cutoffs: CGPA, Findtern score, year and branch; unknown CGPA fails a CGPA cutoff", () => {
  assert.equal(isStudentEligible(student({ cgpa: 5.9 }), driveX), false);
  assert.equal(isStudentEligible(student({ cgpa: null }), driveX), false);
  assert.equal(isStudentEligible(student({ year: 2 }), driveX), false);
  const byScore = { ...driveX, eligibility: { minScore: 6 } };
  assert.equal(isStudentEligible(student({ score: 5 }), byScore), false);
  assert.equal(isStudentEligible(student({ score: null }), byScore), false);
  const byBranch = { ...driveX, eligibility: { branches: ["ece"] } };
  assert.equal(isStudentEligible(student({ branch: "CSE" }), byBranch), false);
  assert.equal(isStudentEligible(student({ branch: "ECE" }), byBranch), true);
});

test("manual include overrides cutoffs; manual exclude beats everything", () => {
  assert.equal(isStudentEligible(student({ cgpa: 5 }), { ...driveX, includeUserIds: ["stu-1"] }), true);
  assert.equal(isStudentEligible(student(), { ...driveX, excludeUserIds: ["stu-1"] }), false);
  assert.equal(
    isStudentEligible(student(), { ...driveX, includeUserIds: ["stu-1"], excludeUserIds: ["stu-1"] }),
    false,
  );
});

// ── Membership proof ───────────────────────────────────────────────────

test("membership: a roster match alone no longer verifies (WP9$)", () => {
  const m = membershipFor({ email: "Asha@Gmail.com", emailVerified: true, domains: ["jklu.edu.in"] });
  assert.deepEqual(m, { status: "claimed", verifiedBy: null });
});

test("membership: college domain verifies only when the inbox is verified", () => {
  assert.deepEqual(
    membershipFor({ email: "asha@jklu.edu.in", emailVerified: true, domains: ["jklu.edu.in"] }),
    { status: "verified", verifiedBy: "email_domain" },
  );
  assert.deepEqual(
    membershipFor({ email: "asha@jklu.edu.in", emailVerified: false, domains: ["jklu.edu.in"] }),
    { status: "claimed", verifiedBy: null },
  );
});

test("membership: lookalike domains do not verify", () => {
  for (const email of ["a@evil-jklu.edu.in", "a@jklu.edu.in.evil.com", "a@xjklu.edu.in"]) {
    assert.equal(
      membershipFor({ email, emailVerified: true, domains: ["jklu.edu.in"] }).status,
      "claimed",
      email,
    );
  }
  // A department subdomain of the college is still the college.
  assert.equal(
    membershipFor({ email: "a@cse.jklu.edu.in", emailVerified: true, domains: ["jklu.edu.in"] }).status,
    "verified",
  );
});

// ── College admin is read-only on student data ─────────────────────────

test("college admin may only run drives, roster and nudges, decide leave requests, and manage their own payout bank and withdrawals", () => {
  for (const ok of ["drive:create", "drive:update", "drive:revoke", "roster:import", "roster:remove", "nudge:send", "bank:update", "payout:request", "leave:decide", "student:decide", "students:export"]) {
    assert.equal(collegeAdminMay(ok), true, ok);
  }
  for (const no of [
    "student:update",
    "student:delete",
    "score:update",
    "offer:respond",
    "proposal:update",
    "membership:update",
    "recording:delete",
    "seat:create",
    "leave:request",
    "membership:end",
    "payout:paid",
    "",
    "drive:create ",
  ]) {
    assert.equal(collegeAdminMay(no), false, no);
  }
});

test("college admin sees every student of their own college, and nobody else's", () => {
  const admin = { uid: "ca-1", role: "college" as const };
  const consented = { collegeId: "college-x", leftAt: null as Date | null };
  assert.equal(canCollegeAdminSee(admin, "college-x", consented), true);
  assert.equal(canCollegeAdminSee(admin, "college-y", consented), false);
  assert.equal(canCollegeAdminSee(admin, "college-x", { ...consented, collegeId: "college-y" }), false);
  assert.equal(canCollegeAdminSee(admin, "college-x", { ...consented, leftAt: new Date() }), false);
  assert.equal(canCollegeAdminSee({ uid: "e", role: "employer" }, "college-x", consented), false);
  assert.equal(canCollegeAdminSee(admin, "", consented), false);
});

test("a college session is a valid session but never an admin, and owns only itself", () => {
  const { cookie } = createSession({ uid: "ca-1", role: "college", email: "tpo@jklu.edu.in", secure: false });
  const s = readSession(cookie.split(";")[0].slice("ft_sid=".length));
  assert.equal(s?.role, "college");
  assert.equal(canAccess(s!, "ca-1"), true);
  assert.equal(canAccess(s!, "stu-1"), false);
});

test("a college session cannot carry admin permissions (an impersonator is allowed: the read-only View as college)", () => {
  const { cookie } = createSession({
    uid: "ca-1",
    role: "college",
    email: "tpo@jklu.edu.in",
    permissions: ["*"],
    secure: false,
  });
  assert.equal(readSession(cookie.split(";")[0].slice("ft_sid=".length)), null);
});

// ── QA-201: a switched-off college shuts its drives ─────────────────────

test("QA-201: a drive of an inactive college refuses the link and every API call as revoked", () => {
  const link = checkDriveLink({ drive: driveX, token, session: employer, collegeActive: false, now: NOW });
  assert.equal(link.ok === false && link.reason, "revoked");
  const api = checkDriveAccess({ drive: driveX, session: employer, joined: true, collegeActive: false, now: NOW });
  assert.equal(api.ok === false && api.reason, "revoked");
  // A wrong token still learns nothing, not even that the college is off.
  const other = generateDriveToken();
  const wrong = checkDriveLink({ drive: driveX, token: other.token, session: employer, collegeActive: false, now: NOW });
  assert.equal(wrong.ok === false && wrong.reason, "bad_token");
});

// ── QA-200: a new link lets out everyone who joined through the old one ─

test("QA-200: reissuing a link swaps the token and deletes the joined rows, in one transaction, and never reopens a closed drive", async () => {
  const { reissueDriveLink } = await import("../college/link.ts");
  const { getTableName } = await import("drizzle-orm");
  const ops: string[] = [];
  let inTx = false;
  const tx = {
    update: (table: never) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          ops.push(`${inTx ? "tx" : "NO-TX"} update ${getTableName(table)} ${JSON.stringify({ tokenHash: values.tokenHash, revokedAt: values.revokedAt })}`);
        },
      }),
    }),
    delete: (table: never) => ({
      where: async () => {
        ops.push(`${inTx ? "tx" : "NO-TX"} delete ${getTableName(table)}`);
      },
    }),
  };
  const db = {
    transaction: async (fn: (t: typeof tx) => Promise<unknown>) => {
      inTx = true;
      try {
        return await fn(tx);
      } finally {
        inTx = false;
      }
    },
  };
  await reissueDriveLink(db as never, "drive-x", "new-hash");
  assert.deepEqual(ops, [
    'tx update college_drives {"tokenHash":"new-hash"}',
    "tx delete college_drive_employers",
  ]);
  // And with its row gone, the employer who joined through the old link is
  // out even though the drive is live with a valid link again.
  const after = checkDriveAccess({ drive: driveX, session: employer, joined: false, collegeActive: true, now: NOW });
  assert.equal(after.ok === false && after.reason, "not_joined");
});

// ── WP8: what a TPO sees of a student ───────────────────────────────────

const onboarding = {
  city: "Jaipur",
  state: "Rajasthan",
  pinCode: "302001",
  linkedinUrl: "https://linkedin.com/in/asha",
  aadhaarNumber: "999911112222",
  panNumber: "ABCDE1234F",
  skills: ["React"],
  experienceJson: [{ id: "e1", company: "Acme", role: "Intern", from: "2026-01-01", to: "2026-03-01", description: "Built" }],
  extraData: {
    aadhaarNumber: "999911112222",
    bankDetails: { accountNumber: "123456789012", ifscCode: "HDFC0001234" },
    academics: { institution: "JKLU", degree: "B.Tech", specialization: "CSE", endYear: "2027", score: "8.1" },
    languages: [{ id: "l1", language: "english", level: "Native" }],
  },
};

test("WP8: a claimed (unverified) student leaks no profile and no artifacts", () => {
  assert.equal(tpoProfile("claimed", onboarding, "+91 9999999999"), null);
  assert.equal(canOpenArtifacts("claimed"), false);
  assert.equal(canOpenArtifacts(""), false);
});

test("WP8: a verified student shows the agreed fields and never Aadhaar, PAN, bank or address", () => {
  const p = tpoProfile("verified", onboarding, "+91 9999999999");
  assert.ok(p);
  assert.equal(p.phone, "+91 9999999999");
  assert.equal(p.city, "Jaipur, Rajasthan");
  assert.deepEqual(p.skills, ["React"]);
  assert.equal(p.education?.institution, "JKLU");
  assert.equal(p.experience[0].company, "Acme");
  assert.equal("bio" in p, false);
  // Work preferences and extracurriculars are placement facts; the emergency contact is not.
  assert.deepEqual(Object.keys(p).sort(), ["city", "education", "experience", "extracurriculars", "hasLaptop", "languages", "links", "phone", "preferredCities", "skills", "workModes"]);
  assert.equal(canOpenArtifacts("verified"), true);
  const dump = JSON.stringify(p);
  for (const secret of ["999911112222", "ABCDE1234F", "123456789012", "HDFC0001234", "302001"]) {
    assert.equal(dump.includes(secret), false, secret);
  }
});

test("WP8: an ended or revoked drive hides its student data; upcoming and live keep it", () => {
  assert.equal(driveDataOpen(driveX, NOW), true);
  assert.equal(driveDataOpen(driveX, NOW - 2 * HOUR), true);
  assert.equal(driveDataOpen(driveX, NOW + 25 * HOUR), false);
  assert.equal(driveDataOpen({ ...driveX, revokedAt: new Date(NOW - 1000) }, NOW), false);
});

test("a claimed (unverified) student shows no score, CGPA, interview or offer progress to the officer", () => {
  const base = {
    userId: "u1", collegeId: "c1", leftAt: null, year: 3, branch: "CSE", cgpa: 8.4, score: 7.9,
    aiStatus: "completed", offersPending: 1, proposals: 2, hired: 1, offersNew: 1, hiredNew: 1, callsPending: 1, interviewsScheduled: 1, driveMeetings: 1,
    lastActivityAt: new Date(NOW),
  };
  const claimed = redactUnverified({ ...base, status: "claimed" as const });
  assert.equal(claimed.score, null);
  assert.equal(claimed.cgpa, null);
  assert.equal(claimed.aiStatus, "not_applied");
  assert.equal(claimed.offersPending, 0);
  assert.equal(claimed.proposals, 0);
  assert.equal(claimed.hired, 0);
  assert.equal(claimed.offersNew, 0);
  assert.equal(claimed.hiredNew, 0);
  assert.equal(claimed.callsPending, 0);
  assert.equal(claimed.interviewsScheduled, 0);
  assert.equal(claimed.driveMeetings, 0);
  assert.equal(claimed.lastActivityAt, null);
  assert.equal(claimed.branch, "CSE", "roster facts stay");

  const verified = redactUnverified({ ...base, status: "verified" as const });
  assert.deepEqual(verified, { ...base, status: "verified" });
});

test("full-time drive: only final-year students (4th year, or 3rd year in semester 6 and up), no override", () => {
  const ft = { ...driveX, kind: "full_time", eligibility: {} };
  assert.equal(isStudentEligible(student({ year: 4 }), ft), true);
  assert.equal(isStudentEligible(student({ year: 3, semester: 6 }), ft), true);
  assert.equal(isStudentEligible(student({ year: 3, semester: 5 }), ft), false);
  assert.equal(isStudentEligible(student({ year: 3 }), ft), false);
  assert.equal(isStudentEligible(student({ year: 2, semester: 8 }), ft), false);
  assert.equal(isStudentEligible(student({ year: null }), ft), false);
  // The officer's hand-include does not open a full-time drive to a 2nd year.
  assert.equal(isStudentEligible(student({ year: 2 }), { ...ft, includeUserIds: ["stu-1"] }), false);
  // Internship drives are unchanged.
  assert.equal(isStudentEligible(student({ year: 2 }), { ...driveX, kind: "internship", eligibility: {} }), true);
});
