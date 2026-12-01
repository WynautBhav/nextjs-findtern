import assert from "node:assert/strict";
import { test } from "node:test";

import { statValueClass } from "./stat-card-class.ts";

for (const fit of [false, true]) {
  for (const featured of [false, true]) {
    test(`StatCard figure keeps leading-none after cn (fit=${fit}, featured=${featured})`, () => {
      const classes = statValueClass(fit, featured).split(/\s+/);
      assert.ok(classes.includes("leading-none"), classes.join(" "));
      // The size and the colour both survive too: the size classes must not be merged away.
      assert.ok(classes.some((c) => c.startsWith("text-[") && /rem|cqi/.test(c)), classes.join(" "));
      assert.ok(classes.some((c) => c.includes("--admin-tile-ink") || c === "text-foreground"), classes.join(" "));
    });
  }
}

test("a long figure is sized to its card, a short one keeps the big type", async () => {
  const { needsFit } = await import("./stat-card-class.ts");
  // Staging: "₹3,56,567.80" spilled 36px out of a Promo codes tile and "₹5,25,000" out of a Payouts tile at 390.
  assert.equal(needsFit("₹3,56,567.80"), true);
  assert.equal(needsFit("₹5,25,000"), true);
  assert.equal(needsFit("₹40,200"), false);
  assert.equal(needsFit(14), false);
  assert.equal(needsFit("76%"), false);
});
