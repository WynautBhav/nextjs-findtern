import { sql } from "drizzle-orm";
import { jsonb, pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";

import type { TemplateOverride } from "../mail-templates/core.ts";

/**
 * Admin › Mails (drizzle/0070, owner brief 5 Dec 2026): the saved words of one automated email. `fields` maps a text path
 * ("subject", "lines.0", "cta") to the default it was written on and the new words; a send uses an edit only while its
 * default still matches (mail-templates/core.ts applyOverride). Reset to default deletes the row.
 */
export const mailTemplateOverrides = pgTable("mail_template_overrides", {
  templateKey: text("template_key").primaryKey(),
  fields: jsonb("fields").$type<TemplateOverride>().notNull().default(sql`'{}'::jsonb`),
  updatedBy: varchar("updated_by"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
