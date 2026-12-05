import { renderEmail, type EmailContent } from "../emails.ts";
import { applyOverride, type TemplateOverride } from "./core.ts";

/**
 * Every automated email is rendered through here at send time, so an admin's saved words (Admin › Mails) reach the real
 * send. Saved edits are read from mail_template_overrides and kept for CACHE_MS; a save or reset on this server clears
 * the cache at once, other servers pick it up within CACHE_MS. Reading them can never stop an email: on any error the
 * default words go out.
 */
const CACHE_MS = 30_000;
let cache: { at: number; map: Map<string, TemplateOverride> } | null = null;

async function readOverrides(): Promise<Map<string, TemplateOverride>> {
  if (!process.env.DATABASE_URL) return new Map();
  // Loaded lazily so the pure email modules (and their tests) never pull in the database.
  const { getDb, schema } = await import("../db/index.ts");
  const rows = await getDb().select({ key: schema.mailTemplateOverrides.templateKey, fields: schema.mailTemplateOverrides.fields }).from(schema.mailTemplateOverrides);
  return new Map(rows.map((r) => [r.key, r.fields ?? {}]));
}

export async function loadOverrides(now = Date.now()): Promise<Map<string, TemplateOverride>> {
  if (cache && now - cache.at < CACHE_MS) return cache.map;
  try {
    cache = { at: now, map: await readOverrides() };
  } catch (err) {
    console.error("[mail-templates] could not read saved edits; sending defaults", err);
    // Remembered like a success, so an outage costs one slow read per CACHE_MS, not one per email.
    cache = { at: now, map: cache?.map ?? new Map() };
    return cache.map;
  }
  return cache.map;
}

export function clearOverrideCache(): void {
  cache = null;
}

/** The email with any saved edits that still fit it. */
export async function withSavedWords(c: EmailContent, load: () => Promise<Map<string, TemplateOverride>> = loadOverrides): Promise<EmailContent> {
  if (!c.template) return c;
  try {
    return applyOverride(c, (await load()).get(c.template.key));
  } catch {
    return c;
  }
}

/** renderEmail with the admin's saved words applied: what every send uses. */
export async function renderMail(c: EmailContent, load?: () => Promise<Map<string, TemplateOverride>>): Promise<ReturnType<typeof renderEmail>> {
  return renderEmail(await withSavedWords(c, load));
}
