import test from "node:test";
import assert from "node:assert/strict";

import {
  journey,
  mostStuck,
  employerMetrics,
  funnel,
  stopParts,
  hiredKindsOf,
  initials,
  stackOf,
  isIndianEmployer,
  offerReply,
  offerReplyOf,
  meetingDetail,
  pct,
  studentMetrics,
  trackCounts,
  trackOf,
  type BoardEmployer,
  type BoardMeeting,
  type BoardOffer,
  type BoardStudent,
} from "./dashboard-board-pure.ts";

const student = (id: string, o: Partial<BoardStudent> = {}): BoardStudent => ({
  id, name: id, email: `${id}@x.in`, phone: null, college: null, collegeId: null, year: null, branch: null, createdAt: null,
  lastSeenAt: null, activityHidden: false, online: false, track: null, profilePct: 0, profileComplete: false, aiStatus: "not_applied",
  feePaid: false, feeRoute: null, cgpaPending: false, openToWork: true, accountType: null, membership: null, guarantee: null, guaranteeWhy: null, score: null, ...o,
});
const offer = (id: string, internId: string, o: Partial<BoardOffer> = {}): BoardOffer => ({
  id, internId, employerId: "e-in", employer: "E", track: "internship", status: "sent", reply: "pending", hired: false, ppo: false, roleTitle: null, createdAt: null, ...o,
});
const meeting = (id: string, internId: string, stage: BoardMeeting["stage"]): BoardMeeting => ({ id, internId, employerId: "e-in", employer: "E", stage, startsAt: null, reason: null, feedback: null });
const employer = (id: string, o: Partial<BoardEmployer> = {}): BoardEmployer => ({
  id, company: id, contact: null, email: null, phone: null, city: null, country: "India", indian: true, size: null, onboarded: false,
  viaDrive: false, inDriveNow: false, fte: "none", createdAt: null, ...o,
});

test("trackOf: a coding rating is tech, scored without one is non-tech, not scored is unknown", () => {
  assert.equal(trackOf({ ratings: { coding: 6, aptitude: 7 }, findternScore: 7 }), "tech");
  assert.equal(trackOf({ ratings: { communication: 8, aptitude: 7 }, findternScore: 7 }), "non_tech");
  assert.equal(trackOf({ ratings: { coding: "7" }, findternScore: 7 }), "non_tech"); // only a number counts
  assert.equal(trackOf({}), null);
  assert.equal(trackOf(null), null);
});

test("isIndianEmployer: by country, else by the +91 code", () => {
  assert.equal(isIndianEmployer("India", "+1"), true);
  assert.equal(isIndianEmployer(" india ", null), true);
  assert.equal(isIndianEmployer("Singapore", "+91"), false);
  assert.equal(isIndianEmployer(null, "+91"), true);
  assert.equal(isIndianEmployer("", "+44"), false);
});

test("offerReply: hired counts as accepted; sent and interview_scheduled wait for a reply", () => {
  assert.equal(offerReply("hired", true), "accepted");
  assert.equal(offerReply("accepted", false), "accepted");
  // processing = the student said yes and the employer is paying; completed = the internship finished. Neither waits.
  assert.equal(offerReply("processing", false), "accepted");
  assert.equal(offerReply("completed", false), "accepted");
  assert.equal(offerReply("sent", false), "pending");
  assert.equal(offerReply("interview_scheduled", false), "pending");
  assert.equal(offerReply("rejected", false), "rejected");
  assert.equal(offerReply("expired", false), "expired");
  assert.equal(offerReply("withdrawn", false), "withdrawn");
});

const data = () => ({
  students: [
    student("a", { track: "tech", aiStatus: "completed", profileComplete: true, guarantee: "active", accountType: "college" }),
    student("b", { accountType: "individual", track: "non_tech", aiStatus: "completed", profileComplete: true, guarantee: "none", openToWork: false, online: true }),
    student("c", { track: "tech", aiStatus: "completed", guarantee: "ended", cgpaPending: true }),
    student("d", { aiStatus: "applied" }),
    student("e", { aiStatus: "sent" }),
  ],
  offers: [
    offer("o1", "a", { reply: "accepted", hired: true, status: "hired" }),
    offer("o2", "b", { track: "full_time", reply: "accepted", hired: true, status: "hired", employerId: "e-sg" }),
    offer("o3", "c", { reply: "rejected", status: "rejected" }),
    offer("o4", "c", { track: "full_time", reply: "rejected", status: "rejected" }),
    offer("o5", "a", { reply: "expired", status: "expired" }),
    offer("o6", "c", { reply: "pending" }),
  ],
  meetings: [meeting("m1", "a", "completed"), meeting("m2", "c", "expired"), meeting("m3", "b", "sent")],
  employers: [employer("e-in"), employer("e-sg", { country: "Singapore", indian: false })],
});

test("studentMetrics: every count is its list, and the pairs split their whole", () => {
  const m = studentMetrics(data());
  const n = (k: keyof typeof m) => m[k].ids.length;
  assert.equal(n("signedUp"), 5);
  assert.equal(n("profileComplete"), 2);
  assert.equal(n("aiApplied"), 5 - 0); // applied, link sent and the three completed
  assert.equal(n("aiInterviewed"), 3);
  assert.equal(n("openToWork") + n("hidden"), n("signedUp"));
  // Account type is what the student chose on the profile: college, individual, or not chosen yet (older accounts).
  assert.equal(n("accountCollege"), 1);
  assert.equal(n("accountIndividual"), 1);
  assert.equal(n("accountUnset"), 3);
  assert.equal(n("accountCollege") + n("accountIndividual") + n("accountUnset"), n("signedUp"));
  assert.equal(n("onlineNow"), 1);
  assert.equal(n("cgpaPending"), 1);
  assert.deepEqual(m.offersAwaiting.ids, ["o6"]);
  assert.deepEqual(m.meetingsAwaiting.ids, ["m3"]);
  assert.deepEqual([m.meetsCompleted.ids, m.meetsExpired.ids], [["m1"], ["m2"]]);
  // o1 and o2 are hired: they count as Hired, not Accepted (B15).
  assert.deepEqual([m.internshipAccepted.ids, m.internshipHired.ids, m.internshipRejected.ids], [[], ["o1"], ["o3"]]);
  assert.deepEqual([m.fullTimeAccepted.ids, m.fullTimeHired.ids, m.fullTimeRejected.ids], [[], ["o2"], ["o4"]]);
  assert.deepEqual(m.offersExpired.ids, ["o5"]);
  assert.deepEqual([m.hiredInternship.ids, m.hiredFullTime.ids], [["a"], ["b"]]);
  assert.equal(n("hiredInternship") + n("hiredFullTime") - n("hiredBoth"), n("hired"));
  assert.deepEqual([m.workIndia.ids, m.workAbroad.ids], [["a"], ["b"]]);
  assert.equal(n("workIndia") + n("workAbroad"), n("hired"));
  assert.deepEqual([m.guaranteeActive.ids, m.guaranteeEnded.ids, m.guaranteeNone.ids], [["a"], ["c"], ["b"]]);
  assert.equal(n("guaranteeActive") + n("guaranteeEnded") + n("guaranteeNone"), n("aiInterviewed"));
  assert.equal(m.offersAwaiting.kind, "offers");
  assert.equal(m.meetsCompleted.kind, "meetings");
});

test("studentMetrics: the tech filter narrows students and their offers and meetings", () => {
  const m = studentMetrics(data(), "tech");
  assert.deepEqual(m.signedUp.ids, ["a", "c"]);
  assert.deepEqual(m.internshipRejected.ids, ["o3"]);
  assert.deepEqual(m.fullTimeAccepted.ids, []); // b's offer is non-tech
  assert.deepEqual(m.meetingsAwaiting.ids, []);
  const nt = studentMetrics(data(), "non_tech");
  assert.deepEqual(nt.signedUp.ids, ["b"]);
  assert.deepEqual(nt.workAbroad.ids, ["b"]);
});

test("trackCounts: tech + non-tech + not yet interviewed = all", () => {
  assert.deepEqual(trackCounts(data().students), { all: 5, tech: 2, non_tech: 1, unknown: 2 });
});

test("employerMetrics: pairs split the signups, sizes cover every employer, offers count proposals", () => {
  const employers = [
    employer("e1", { onboarded: true, viaDrive: true, inDriveNow: true, size: "11-50", fte: "approved" }),
    employer("e2", { onboarded: true, size: "1000+", fte: "applied", indian: false, country: "UAE" }),
    employer("e3", { size: "weird" }),
  ];
  const m = employerMetrics({ employers, offers: data().offers });
  assert.equal(m.signedUp.ids.length, 3);
  assert.equal(m.onboarded.ids.length, 2);
  assert.deepEqual([m.viaDrive.ids, m.direct.ids], [["e1"], ["e2", "e3"]]);
  assert.deepEqual([m.indian.ids, m.foreign.ids], [["e1", "e3"], ["e2"]]);
  assert.deepEqual(m.inDriveNow.ids, ["e1"]);
  assert.deepEqual([m.fteApproved.ids, m.fteRequested.ids], [["e1"], ["e2"]]);
  assert.equal(m.sizes.reduce((s, b) => s + b.list.ids.length, 0), 3);
  assert.deepEqual(m.sizes.find((b) => b.bucket === "Not given")!.list.ids, ["e3"]);
  assert.deepEqual([m.internshipOffers.ids.length, m.fullTimeOffers.ids.length], [4, 2]);
  assert.deepEqual([m.hiredInternship.ids, m.hiredFullTime.ids], [["o1"], ["o2"]]);
});

test("employerMetrics: the journey counts companies, each stop inside the one before", () => {
  const employers = [employer("e-in", { onboarded: true }), employer("e-sg", { onboarded: true, indian: false }), employer("e-x")];
  const m = employerMetrics({ employers, offers: data().offers });
  assert.deepEqual(m.sentOffer.ids, ["e-in", "e-sg"]);
  assert.deepEqual(m.madeHire.ids, ["e-in", "e-sg"]);
  assert.deepEqual([m.hiredOnInternship.ids, m.hiredOnFullTime.ids], [["e-in"], ["e-sg"]]);
  // a company with offers but no hire is not in madeHire
  const m2 = employerMetrics({ employers, offers: data().offers.filter((o) => o.id !== "o2") });
  assert.deepEqual(m2.madeHire.ids, ["e-in"]);
  assert.deepEqual(m2.sentOffer.ids, ["e-in"]);
});

test("pct: null on a zero base", () => {
  assert.equal(pct(1, 0), null);
  assert.equal(pct(1, 3), 33);
});

test("studentMetrics: each offer type splits its total into accepted, rejected, expired, withdrawn and waiting", () => {
  const offers = [
    offer("i1", "a", { reply: "accepted" }),
    offer("i2", "a", { reply: "accepted" }),
    offer("i2h", "a", { reply: "accepted", hired: true, status: "hired" }),
    offer("i3", "a", { reply: "rejected" }),
    offer("i4", "a", { reply: "expired" }),
    offer("i5", "a", { reply: "withdrawn" }),
    offer("i6", "a", { reply: "pending" }),
    offer("f1", "a", { track: "full_time", reply: "withdrawn" }),
    offer("f2", "a", { track: "full_time", reply: "accepted" }),
    offer("x1", "nobody", { reply: "accepted" }), // not one of the students: left out
  ];
  const m = studentMetrics({ students: [student("a")], offers, meetings: [], employers: [] });
  assert.deepEqual(m.internshipAll.ids, ["i1", "i2", "i2h", "i3", "i4", "i5", "i6"]);
  assert.deepEqual(
    [m.internshipAccepted.ids, m.internshipHired.ids, m.internshipRejected.ids, m.internshipExpired.ids, m.internshipWithdrawn.ids, m.internshipWaiting.ids],
    [["i1", "i2"], ["i2h"], ["i3"], ["i4"], ["i5"], ["i6"]],
  );
  assert.deepEqual([m.fullTimeAll.ids, m.fullTimeWithdrawn.ids, m.fullTimeExpired.ids], [["f1", "f2"], ["f1"], []]);
  for (const t of ["internship", "fullTime"] as const) {
    const parts = (["Accepted", "Hired", "Rejected", "Expired", "Withdrawn", "Waiting"] as const).reduce((s, k) => s + m[`${t}${k}`].ids.length, 0);
    assert.equal(parts, m[`${t}All`].ids.length, `${t} parts add up to the total`);
  }
});

test("initials: letters and digits only, so brackets and dots never show", () => {
  assert.equal(initials("Acme (Test)"), "AT");
  assert.equal(initials("Meridian Labs (old)"), "MO");
  assert.equal(initials("(Beta) Corp"), "BC");
  assert.equal(initials("ishita"), "I");
  assert.equal(initials("  "), "·");
});

test("stackOf: at most 10 blocks, the 10th becomes +N when more are left", () => {
  const ids = (k: number) => Array.from({ length: k }, (_, i) => `e${i}`);
  assert.deepEqual(stackOf(ids(3)), { shown: ids(3), more: 0 });
  assert.deepEqual(stackOf(ids(10)), { shown: ids(10), more: 0 });
  assert.deepEqual(stackOf(ids(24)), { shown: ids(9), more: 15 });
  assert.equal(stackOf(ids(24)).shown.length + 1, 10);
});

test("funnel: a station counts everyone who got this far, so stopped always equals waiting", () => {
  // c and d finished the AI interview without a complete profile; e is only signed up.
  const f = funnel([
    ["a", "b", "c", "d", "e"], // signed up
    ["a", "b"], // profile complete
    ["a", "c", "d"], // AI interviewed
    ["c"], // hired
  ]);
  assert.deepEqual(f.map((s) => s.reached.length), [5, 4, 3, 1]);
  assert.deepEqual(f[1].reached, ["a", "b", "c", "d"]);
  assert.deepEqual(f[1].skipped, ["c", "d"]); // moved on without a complete profile
  assert.deepEqual(f.map((s) => s.waiting), [["e"], ["b"], ["a", "d"], []]);
  for (let i = 0; i < f.length - 1; i++) {
    assert.equal(f[i].reached.length - f[i + 1].reached.length, f[i].waiting.length, `stop ${i}: drop = waiting`);
    assert.ok(f[i + 1].reached.every((id) => f[i].reached.includes(id)), `stop ${i + 1} is inside stop ${i}`);
  }
  // A clean, nested funnel is unchanged.
  const clean = funnel([["a", "b"], ["a"]]);
  assert.deepEqual([clean[0].reached, clean[0].skipped, clean[1].reached], [["a", "b"], [], ["a"]]);
});

test("studentMetrics: meetings split their total into completed, upcoming, waiting, expired and withdrawn", () => {
  const meetings = [
    meeting("m1", "a", "completed"),
    meeting("m2", "a", "completed"),
    meeting("m3", "a", "accepted"),
    meeting("m4", "a", "sent"),
    meeting("m5", "a", "expired"),
    meeting("m6", "a", "withdrawn"),
    meeting("m7", "nobody", "completed"), // not one of the students: left out
    meeting("m8", "a", "expired"), // a declined meeting is expired (MEET_STAGE)
  ];
  const m = studentMetrics({ students: [student("a")], offers: [], meetings, employers: [] });
  assert.deepEqual(m.meetsAll.ids, ["m1", "m2", "m3", "m4", "m5", "m6", "m8"]);
  assert.deepEqual(
    [m.meetsCompleted.ids, m.meetsUpcoming.ids, m.meetingsAwaiting.ids, m.meetsExpired.ids, m.meetsWithdrawn.ids],
    [["m1", "m2"], ["m3"], ["m4"], ["m5", "m8"], ["m6"]],
  );
  const parts = [m.meetsCompleted, m.meetsUpcoming, m.meetingsAwaiting, m.meetsExpired, m.meetsWithdrawn].reduce((s, l) => s + l.ids.length, 0);
  assert.equal(parts, m.meetsAll.ids.length);
});

test("offerReplyOf: an unanswered offer whose start day has passed is expired, as on the Proposal pipeline", () => {
  const past = { startDate: "2020-01-01" };
  const now = new Date("2026-11-28T12:00:00Z");
  assert.equal(offerReplyOf({ status: "sent", hiredAt: null, offerDetails: past }, now), "expired");
  assert.equal(offerReplyOf({ status: "accepted", hiredAt: null, offerDetails: past }, now), "expired"); // unpaid past start
  assert.equal(offerReplyOf({ status: "processing", hiredAt: null, offerDetails: past }, now), "accepted"); // money in flight
  assert.equal(offerReplyOf({ status: "completed", hiredAt: null, offerDetails: past }, now), "accepted");
  assert.equal(offerReplyOf({ status: "sent", hiredAt: null, offerDetails: { startDate: "2099-01-01" } }, now), "pending");
});

test("studentMetrics: hires split into internship running, internship completed, full-time and PPO, adding up to every hire", () => {
  const d = {
    students: [student("a"), student("b"), student("c"), student("d")],
    offers: [
      offer("h1", "a", { hired: true, reply: "accepted", status: "hired" }),
      offer("h2", "b", { hired: true, reply: "accepted", status: "completed" }),
      offer("h3", "c", { hired: true, reply: "accepted", status: "hired", track: "full_time" }),
      offer("h4", "b", { hired: true, reply: "accepted", status: "hired", track: "full_time", ppo: true }), // after b's internship
      offer("x", "d", { reply: "pending" }),
    ],
    meetings: [],
    employers: [{ id: "e-in", indian: true }],
  };
  const m = studentMetrics(d);
  assert.deepEqual(m.placeInternRunning.ids, ["h1"]);
  assert.deepEqual(m.placeInternCompleted.ids, ["h2"]);
  assert.deepEqual(m.placeFullTime.ids, ["h3"]);
  assert.deepEqual(m.placePpo.ids, ["h4"]);
  assert.equal(m.placeAll.ids.length, 4);
});

test("meetingDetail: a withdrawn meeting says who withdrew it and why; a completed one carries the employer's feedback", () => {
  assert.deepEqual(meetingDetail({ stage: "withdrawn", cancelledBy: "employer", cancelReason: "Role filled", notes: null }), { reason: "Withdrawn by the employer: Role filled", feedback: null });
  assert.deepEqual(meetingDetail({ stage: "withdrawn", cancelledBy: "intern", cancelReason: " ", notes: null }), { reason: "Withdrawn by the student, no reason given", feedback: null });
  assert.deepEqual(meetingDetail({ stage: "completed", cancelledBy: null, cancelReason: null, notes: "admin note\nfeedback_text: Strong React.\nGood fit" }), { reason: null, feedback: "Strong React.\nGood fit" });
  assert.deepEqual(meetingDetail({ stage: "completed", cancelledBy: null, cancelReason: null, notes: "admin note only" }), { reason: null, feedback: "No feedback written" });
  assert.deepEqual(meetingDetail({ stage: "sent", cancelledBy: null, cancelReason: null, notes: null }), { reason: null, feedback: null });
});

// Bug 30 Nov 2026: the Hired branches counted each student once by their NEWEST hire, so a student hired as an intern
// and later full-time vanished from Internship, and Master data (every kind of hire) disagreed. One rule now: a student
// is in a branch when they were hired that way at least once (a PPO is full-time); "both ways" makes the parts add up.
test("hired branches count every kind of hire a student has, the same rule as Master data", () => {
  const students = ["a", "b", "c", "d"].map((id) => student(id));
  const offers = [
    offer("o1", "a", { hired: true, track: "internship" }),
    offer("o2", "a", { hired: true, track: "full_time", ppo: true, createdAt: "2026-11-20T00:00:00Z" }), // a: intern, then PPO
    offer("o3", "b", { hired: true, track: "internship" }),
    offer("o4", "c", { hired: true, track: "full_time" }),
    offer("o5", "d", { hired: false, track: "full_time" }),
  ];
  const m = studentMetrics({ students, offers, meetings: [], employers: [] } as never, "all");
  assert.deepEqual([...m.hiredInternship.ids].sort(), ["a", "b"]);
  assert.deepEqual([...m.hiredFullTime.ids].sort(), ["a", "c"]);
  assert.deepEqual(m.hiredBoth.ids, ["a"]);
  assert.equal(m.hiredInternship.ids.length + m.hiredFullTime.ids.length - m.hiredBoth.ids.length, m.hired.ids.length);
  // Master data reads the same function: a is Internship + PPO, c is Full-time.
  assert.deepEqual(hiredKindsOf(offers.filter((o) => o.internId === "a")), { internship: true, fullTime: false, ppo: true });
  assert.deepEqual(hiredKindsOf(offers.filter((o) => o.internId === "c")), { internship: false, fullTime: true, ppo: false });
  assert.deepEqual(hiredKindsOf(offers.filter((o) => o.internId === "d")), { internship: false, fullTime: false, ppo: false });
});

// Owner, 30 Nov 2026: "AI interview sent = AI interview scheduled", an unpaid student cannot apply (the apply route
// refuses with 402), and the badges under a step add up to its "still at this step".
test("stopParts: Not paid yet sits under Profile completed; Applied splits into waiting, link sent, expired", () => {
  const students = [
    student("p1", { profileComplete: true, feePaid: false }),
    student("p2", { profileComplete: true, feePaid: true }),
    student("p3", { profileComplete: true, feePaid: false }),
    ...["w1", "w2"].map((id) => student(id, { profileComplete: true, feePaid: true, aiStatus: "applied" })),
    ...["s1", "s2", "s3"].map((id) => student(id, { profileComplete: true, feePaid: true, aiStatus: "sent" })),
    student("x1", { profileComplete: true, feePaid: true, aiStatus: "expired" }),
    student("i1", { profileComplete: true, feePaid: true, aiStatus: "completed" }),
    student("u1"),
  ];
  const m = studentMetrics({ students, offers: [], meetings: [], employers: [] });
  const path = funnel([m.signedUp.ids, m.profileComplete.ids, m.aiApplied.ids, m.aiInterviewed.ids, m.hired.ids]);
  const parts = stopParts(path, students);
  assert.deepEqual(parts.notPaid.ids, ["p1", "p3"]);
  assert.deepEqual(parts.aiWaiting.ids, ["w1", "w2"]);
  assert.deepEqual(parts.aiSent.ids, ["s1", "s2", "s3"]);
  assert.deepEqual(parts.aiExpired.ids, ["x1"]);
  // The Applied badges are exactly who is still at that step; Not paid yet is a part of Profile completed's.
  assert.equal(parts.aiWaiting.ids.length + parts.aiSent.ids.length + parts.aiExpired.ids.length, path[2].waiting.length);
  assert.ok(parts.notPaid.ids.every((id) => path[1].waiting.includes(id)));
});

test("journey: six nested stages, parts and stop-points add up, lanes split every receiver once", () => {
  const S = (id: string, o: Partial<{ profileComplete: boolean; feePaid: boolean; feeRoute: "paid" | "college" | "promo" | null; aiStatus: string }> = {}) => ({
    id, profileComplete: false, feePaid: false, feeRoute: null, aiStatus: "not_applied", ...o,
  });
  const students = [
    S("a"),
    S("b", { profileComplete: true }),
    S("c", { profileComplete: true, feePaid: true, feeRoute: "paid" }),
    S("d", { profileComplete: true, feePaid: true, feeRoute: "college", aiStatus: "applied" }),
    S("e", { profileComplete: true, feePaid: true, feeRoute: "promo", aiStatus: "sent" }),
    S("f", { profileComplete: true, feePaid: true, feeRoute: "promo", aiStatus: "expired" }),
    S("g", { profileComplete: true, feePaid: true, feeRoute: "college", aiStatus: "completed" }),
    // Interviewed with an unfinished profile and no fee row (legacy): reaches every stage by its later step.
    S("h", { aiStatus: "completed" }),
    S("i", { profileComplete: true, feePaid: true, feeRoute: "paid", aiStatus: "completed" }),
  ];
  const offers = [
    { internId: "g", track: "internship" as const, reply: "accepted" as const, hired: true },
    { internId: "g", track: "full_time" as const, reply: "pending" as const, hired: false },
    { internId: "h", track: "internship" as const, reply: "rejected" as const, hired: false },
    { internId: "h", track: "internship" as const, reply: "pending" as const, hired: false },
  ];
  const j = journey(students, offers);
  assert.deepEqual(j.stages.map((s) => s.reached.length), [9, 8, 7, 6, 5, 3]);
  // Each stage's reached = next stage's reached + who stopped there (the last stage: no proposal yet).
  for (let k = 0; k < 5; k++) assert.equal(j.stages[k].reached.length, j.stages[k + 1].reached.length + j.stages[k].waiting.length);
  const fee = j.stages[2];
  assert.deepEqual(fee.parts.map((p) => [p.key, p.ids.length]), [["paid", 2], ["college", 2], ["promo", 2], ["none", 1]]);
  assert.equal(fee.parts.reduce((n, p) => n + p.ids.length, 0), fee.reached.length);
  for (const s of j.stages) assert.equal(s.waitingParts.reduce((n, p) => n + p.ids.length, 0), s.waiting.length, s.key);
  assert.deepEqual(j.stages[4].waitingParts.map((p) => p.ids), [["e"], ["f"]]);
  assert.deepEqual(j.stages[5].waiting, ["i"]);
  assert.deepEqual(j.internship, { received: ["g", "h"], hired: ["g"], acceptedOnly: [], awaiting: ["h"], closed: [] });
  assert.deepEqual(j.fullTime, { received: ["g"], hired: [], acceptedOnly: [], awaiting: ["g"], closed: [] });
});

test("journey: who got a proposal splits into internship only, full-time only and both; same for hired", () => {
  const S = (id: string, aiStatus = "completed") => ({ id, profileComplete: true, feePaid: true, feeRoute: "paid" as const, aiStatus });
  const students = ["a", "b", "c", "d", "e", "f", "g"].map((id) => S(id));
  const O = (internId: string, track: "internship" | "full_time", reply: "accepted" | "pending" | "rejected", hired = false) => ({ internId, track, reply, hired });
  const offers = [
    O("a", "internship", "accepted", true), O("a", "full_time", "accepted", true), // both, hired both ways
    O("b", "internship", "accepted", true), O("b", "full_time", "pending"), // both, hired on internship only
    O("c", "internship", "pending"), O("c", "internship", "rejected"), // internship only, two proposals
    O("d", "full_time", "accepted", true), // full-time only, hired
    O("e", "internship", "rejected"), // internship only
  ];
  const j = journey(students, offers);
  const len = (x: Record<string, string[]>) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v.length]));
  assert.deepEqual(len(j.split), { any: 5, internshipOnly: 2, fullTimeOnly: 1, both: 2 });
  assert.deepEqual(len(j.hiredSplit), { any: 3, internshipOnly: 1, fullTimeOnly: 1, both: 1 });
  for (const s of [j.split, j.hiredSplit]) assert.equal(s.internshipOnly.length + s.fullTimeOnly.length + s.both.length, s.any.length);
  // The split agrees with the lanes and with the last stage's "no proposal yet".
  assert.equal(j.split.internshipOnly.length + j.split.both.length, j.internship.received.length);
  assert.equal(j.split.fullTimeOnly.length + j.split.both.length, j.fullTime.received.length);
  assert.equal(j.hiredSplit.internshipOnly.length + j.hiredSplit.both.length, j.internship.hired.length);
  assert.equal(j.split.any.length + j.stages[5].waiting.length, j.stages[5].reached.length);
});

test("mostStuck: the stop holding the most people, in plain words, counting the lanes' unanswered students", () => {
  const S = (id: string, o: Partial<{ profileComplete: boolean; feePaid: boolean; aiStatus: string }> = {}) => ({ id, profileComplete: false, feePaid: false, feeRoute: null, aiStatus: "not_applied", ...o });
  const done = { profileComplete: true, feePaid: true, aiStatus: "completed" };
  const students = [S("a"), S("b", done), S("c", done), S("d", done), S("e", done)];
  const pending = (internId: string) => ({ internId, track: "internship" as const, reply: "pending" as const, hired: false });
  // 3 interviewed with no proposal beat 1 who has not finished the profile.
  assert.deepEqual(mostStuck(journey(students, [pending("e")])), { count: 3, text: "3 interviewed, no proposal yet" });
  // 4 waiting on an internship reply beat everything else.
  assert.deepEqual(mostStuck(journey(students, ["b", "c", "d", "e"].map(pending))), { count: 4, text: "4 haven't replied to an internship proposal" });
  assert.equal(mostStuck(journey([], [])), null);
});
