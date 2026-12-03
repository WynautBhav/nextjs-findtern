import { inArray } from "drizzle-orm";

import { getDb, schema } from "@/lib/db";

export type Contact = { email: string | null; phone: string | null };

/** `+91 98765 43210`, the way the people lists word it; null when there is no number. */
export const phoneText = (countryCode: string | null | undefined, number: string | null | undefined): string | null =>
  number ? `${countryCode ?? ""} ${number}`.trim() : null;

/**
 * Email and phone for the people an admin window names, in one query per kind. Admin-only: callers are admin pages
 * behind the admin guard (or a TPO's own students); never call this from an employer route.
 */
export async function loadContacts(ids: { users?: readonly string[]; employers?: readonly string[] }): Promise<Map<string, Contact>> {
  const db = getDb();
  const out = new Map<string, Contact>();
  const users = [...new Set(ids.users ?? [])];
  const employers = [...new Set(ids.employers ?? [])];
  const [u, e] = await Promise.all([
    users.length ? db.select({ id: schema.users.id, email: schema.users.email, cc: schema.users.countryCode, phone: schema.users.phoneNumber }).from(schema.users).where(inArray(schema.users.id, users)) : [],
    employers.length ? db.select({ id: schema.employers.id, email: schema.employers.companyEmail, cc: schema.employers.countryCode, phone: schema.employers.phoneNumber }).from(schema.employers).where(inArray(schema.employers.id, employers)) : [],
  ]);
  for (const r of [...u, ...e]) out.set(r.id, { email: r.email, phone: phoneText(r.cc, r.phone) });
  return out;
}
