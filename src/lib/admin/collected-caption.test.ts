import assert from "node:assert/strict";
import { test } from "node:test";

import { collectedCaption } from "./collected-caption.ts";

const money = (inr: number, usd = 0) => ({ inr, usd });

test("with no refunds the caption is the window only", () => {
  assert.equal(collectedCaption({ collectedGrossWeek: money(500_000), refundedWeek: money(0) }), "last 7 days, India time");
});

test("with refunds the caption names both parts of the net", () => {
  const c = collectedCaption({ collectedGrossWeek: money(12_000_000), refundedWeek: money(2_950_000) });
  assert.match(c, /1,20,000/);
  assert.match(c, /29,500/);
  assert.match(c, /refunded/);
});

test("dollars are named beside rupees, never converted into them", () => {
  const c = collectedCaption({ collectedGrossWeek: money(1_000_000, 45_000), refundedWeek: money(0, 5_000) });
  assert.match(c, /₹10,000 \+ \$450/);
  assert.match(c, /\$50 refunded/);
  assert.doesNotMatch(c, /₹.*50,000/);
});
