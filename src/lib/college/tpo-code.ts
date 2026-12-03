import { generateTpoCode } from "@/lib/college/code";
import { getDb, schema } from "@/lib/db";
import { isUniqueViolation } from "@/lib/promo";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Insert the college's TPO code (100% off the interview fee) with seat cap `cap`.
 * A duplicate random code retries; each try is a savepoint, so a unique violation
 * does not abort an outer transaction. Null when the college already has a code
 * (its own unique index) or five codes collided.
 * `terms` (admin Promo codes > Create for a college): the admin's own code text and discount instead of a random 100% one;
 * one try, since a typed code that is taken is the admin's to change.
 */
export async function createTpoCode(ex: Db | Tx, collegeId: string, cap: number, terms?: { code: string; discountType: "percentage" | "fixed"; discountValue: number }): Promise<string | null> {
  for (let attempt = 0; attempt < (terms ? 1 : 5); attempt++) {
    try {
      const [row] = await ex.transaction((sp) =>
        sp
          .insert(schema.promoCodes)
          .values({ code: terms?.code ?? generateTpoCode(), description: "College TPO code", discountType: terms?.discountType ?? "percentage", discountValue: terms?.discountValue ?? 100, maxUsages: cap, appliesTo: "intern", collegeId })
          .returning({ code: schema.promoCodes.code }),
      );
      return row.code;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  return null;
}
