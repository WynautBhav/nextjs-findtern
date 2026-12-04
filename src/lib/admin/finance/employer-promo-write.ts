import { and, inArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { allows } from "@/lib/admin/permissions";
import { realEmployers } from "@/lib/admin/scope";
import { getDb, schema } from "@/lib/db";

/** Shared by the Employers promo routes (create, edit, deactivate). */

export const PROMO_CODE_TAKEN = "That code already exists.";
export const PROMO_NOT_FOUND = "Promo code not found";

/** A Findtern Pro code is stored applies_to 'subscription' (checkout accepts it nowhere else); every other product is 'employer'. */
export const appliesToFor = (product: string) => (product === "pro" ? "subscription" : "employer");

/** Writes here are Accounts' (transactions:write), the same bar as the other Billing money routes. */
export const mayWritePromos = (permissions: readonly string[] | undefined) => allows(permissions, ["transactions:write"]);

export const forbidden = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

/** True when any picked id is not a real employer (unknown id, the internal test employers). `ids` are de-duplicated. */
export async function hasUnknownEmployers(ids: readonly string[]): Promise<boolean> {
  if (!ids.length) return false;
  const rows = await getDb()
    .select({ id: schema.employers.id })
    .from(schema.employers)
    .where(and(inArray(schema.employers.id, [...ids]), realEmployers()));
  return rows.length !== ids.length;
}

/** WHERE for "a code with this name already exists", on the same expression as the promo_codes_code_ci_unique index. */
export const codeClashWhere = (normalizedCode: string) => sql`lower(btrim(${schema.promoCodes.code})) = ${normalizedCode.toLowerCase()}`;
