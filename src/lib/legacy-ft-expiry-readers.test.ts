import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { internOfferOverlay } from "./intern-offer-view.ts";
import { expiryOf } from "./proposal-expiry.ts";
import { withTrueProposalStatus } from "./admin/tracker.ts";
import { proposalPipelineStatus } from "./admin/proposal-pipeline.ts";

const NOW = new Date("2026-11-30T10:00:00Z");
const DAY = 86_400_000;
// A legacy full-time offer: accepted, unpaid, no offerDetails.acceptedAt; only updatedAt (20 days ago) says when.
const legacy = { id: "p1", status: "accepted", hiredAt: null, currency: "INR", offerDetails: { fullTimeOffer: { annualCtc: 600000 } }, updatedAt: new Date(NOW.getTime() - 20 * DAY) };

test("a legacy full-time acceptance older than 14 days is expired in every reader that is handed updatedAt", () => {
  assert.equal(expiryOf(legacy, NOW).reason, "unpaid_past_start");
  assert.equal(proposalPipelineStatus(legacy, NOW), "expired");
  assert.equal(withTrueProposalStatus([legacy], NOW)[0].status, "expired");
  assert.equal(internOfferOverlay(legacy, null, NOW).kind, "expired_unpaid");
});

// The readers below build their ExpiryInput by hand from a row; each line must carry updatedAt or it disagrees with the sweeper.
test("every hand-built expiry input carries updatedAt", () => {
  const spots: [string, RegExp][] = [
    ["./admin/tracker.ts", /(expiryOf|effectiveProposalStatus)\(\{/],
    ["./admin/project-offers.ts", /const rule = \{/],
    ["./admin/master-data.ts", /proposalPipelineStatus\(\{/],
    ["./intern-offer-view.ts", /expiryOf\(\{/],
    ["./employer-visibility.ts", /expiryOf\(\{/],
    ["../app/admin/proposal-tracker/page.tsx", /const rule = \{/],
    ["../app/admin/proposal-tracker/[id]/page.tsx", /expiryOf\(\{/],
    ["../app/college/students/[id]/page.tsx", /expiryOf\(\{/],
    ["../app/api/proposals/[id]/cgpa-ack/route.ts", /expiryOf\(\{/],
    ["../components/employer/proposal-state.ts", /acceptedUnpaidExpired\(\{/],
  ];
  const bad: string[] = [];
  for (const [f, re] of spots) {
    const lines = readFileSync(new URL(f, import.meta.url), "utf8").split("\n").filter((l) => re.test(l));
    assert.ok(lines.length > 0, f);
    for (const l of lines) if (!/updatedAt/.test(l)) bad.push(`${f}: ${l.trim().slice(0, 90)}`);
  }
  assert.deepEqual(bad, []);
});
