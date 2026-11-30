import { z } from "zod";

import { MAX_MINOR, parsePricingConfig, type CompletionBonusBands, type PricingConfig, type StipendBands } from "../pricing-config.ts";
import { diffFields } from "./audit.ts";
import { perHireFeeBodySchema, isPerHireFeeBody } from "./per-hire-fee-setting.ts";
import { completionBonusBodySchema, isCompletionBonusBody, isStipendBody, pricingConfigAuditMeta, stipendAuditMeta, stipendBodySchema } from "./pricing-config-setting.ts";
import type { PerHireFeeSetting } from "../per-hire-fee.ts";
import { isSubscriptionConfigBody, parseSubscriptionConfigPut } from "../subscription/config-put.ts";
import type { SubscriptionConfig } from "../employer-subscription.ts";
import { isUpfrontDiscountBody, upfrontDiscountBodySchema, type UpfrontDiscount } from "../upfront-discount.ts";

/**
 * The pure half of `PUT /api/admin/pricing`: which of the three settings a
 * body is for, and whether it is valid. Pure (zod only), so `node --test`
 * covers it without a database; the route does the permission check, the
 * writes, the audit row and the cache purge around it.
 */

const activationFeeBodySchema = z.object({
  internActivationFeeMinor: z
    .number()
    .int()
    .min(0)
    .max(MAX_MINOR)
    .refine((v) => v > 0, "Fee must be above zero"),
});

export type PricingPut =
  | { kind: "stipend"; bands: StipendBands }
  | { kind: "completionBonus"; bands: CompletionBonusBands }
  | { kind: "perHireFee"; bands: PerHireFeeSetting }
  | { kind: "activationFee"; feeMinor: number }
  | { kind: "subscription"; config: SubscriptionConfig }
  | { kind: "upfrontDiscount"; rule: UpfrontDiscount }
  | { kind: "invalid"; error: string };

/** Picks the schema by the body's shape (stipend, then per-hire switches, then the activation fee) and validates it. */
export function parsePricingPut(body: unknown): PricingPut {
  if (isSubscriptionConfigBody(body)) {
    const r = parseSubscriptionConfigPut(body);
    return r.ok ? { kind: "subscription", config: r.config } : { kind: "invalid", error: r.error };
  }
  if (isUpfrontDiscountBody(body)) {
    const r = upfrontDiscountBodySchema.safeParse(body);
    return r.success ? { kind: "upfrontDiscount", rule: r.data.upfrontDiscount } : { kind: "invalid", error: r.error.issues[0]?.message ?? "Invalid input" };
  }
  if (isStipendBody(body)) {
    const r = stipendBodySchema.safeParse(body);
    return r.success ? { kind: "stipend", bands: r.data.internStipendBands } : { kind: "invalid", error: r.error.issues[0]?.message ?? "Invalid input" };
  }
  if (isCompletionBonusBody(body)) {
    const r = completionBonusBodySchema.safeParse(body);
    return r.success ? { kind: "completionBonus", bands: r.data.completionBonusBands } : { kind: "invalid", error: r.error.issues[0]?.message ?? "Invalid input" };
  }
  if (isPerHireFeeBody(body)) {
    const r = perHireFeeBodySchema.safeParse(body);
    return r.success ? { kind: "perHireFee", bands: r.data.perHireFeeBands } : { kind: "invalid", error: r.error.issues[0]?.message ?? "Invalid input" };
  }
  const r = activationFeeBodySchema.safeParse(body);
  return r.success ? { kind: "activationFee", feeMinor: r.data.internActivationFeeMinor } : { kind: "invalid", error: r.error.issues[0]?.message ?? "Invalid input" };
}

/** Audit meta for a stipend save: both full values, the plans that moved, and `{from,to}` per changed field. */
export function stipendSaveAuditMeta(from: StipendBands, to: StipendBands) {
  const a: PricingConfig = parsePricingConfig({ stipendBands: from });
  const b: PricingConfig = parsePricingConfig({ stipendBands: to });
  return { ...stipendAuditMeta(from, to), changes: pricingConfigAuditMeta(a, b).changes };
}

/** The audit key per band: a *Minor name, so the log shows "Bonus, 8 and up: ₹3,000 → ₹3,200" (labels in audit-details.ts). */
const BONUS_AUDIT_KEY = { standard: "bonusBelow6Minor", skilled: "bonus6To8Minor", assured: "bonus8UpMinor" } as const;
const byAuditKey = (b: CompletionBonusBands) =>
  Object.fromEntries((Object.keys(BONUS_AUDIT_KEY) as (keyof typeof BONUS_AUDIT_KEY)[]).map((k) => [BONUS_AUDIT_KEY[k], b[k]]));

/** Audit meta for a completion bonus save: `{from,to}` per band that moved, in paise under readable keys. */
export function completionBonusAuditMeta(from: CompletionBonusBands, to: CompletionBonusBands) {
  return { changes: diffFields(byAuditKey(from), byAuditKey(to)) };
}

/** Audit meta for an activation-fee save: the long-standing `value` plus `{from,to}` per changed field. */
export function activationFeeAuditMeta(from: unknown, to: number) {
  const a = parsePricingConfig({ activationFeeMinor: from });
  const b = parsePricingConfig({ activationFeeMinor: to });
  return { value: { from, to }, changes: pricingConfigAuditMeta(a, b).changes };
}

/**
 * Every cached page that prints a price: the whole site layout, and
 * /llms.txt (a route handler with its own hourly cache). Each pricing write
 * purges all of these.
 */
export const PRICING_REVALIDATE: readonly { path: string; type?: "layout" | "page" }[] = [
  { path: "/", type: "layout" },
  { path: "/llms.txt" },
];
