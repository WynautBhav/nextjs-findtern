import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { recordAdminAudit } from "@/lib/admin/audit";
import { allows } from "@/lib/admin/permissions";
import { getDb, schema } from "@/lib/db";
import { overrideProblems, toOverride } from "@/lib/mail-templates/core";
import { allowedPlaceholders, mailTemplate } from "@/lib/mail-templates/registry";
import { clearOverrideCache } from "@/lib/mail-templates/send";
import { requireMutation } from "@/lib/guards-mutation";

const saveSchema = z.object({
  key: z.string().min(1).max(120),
  fields: z.record(z.string().max(120), z.string().max(4000)).refine((f) => Object.keys(f).length <= 60),
});
const resetSchema = z.object({ key: z.string().min(1).max(120) });

const noWrite = (permissions: string[] | undefined) =>
  allows(permissions, ["cms:write"]) ? null : NextResponse.json({ error: "Editing emails needs the website content permission (cms:write)." }, { status: 403 });

/**
 * Admin › Mails: save the words of one automated email. The body holds the texts the admin sees; only those that differ
 * from the default are stored, each with the default it was written on. Nothing differing = the email is back to default.
 * Layout, links, codes and figures are never in `fields`, so they cannot be changed here.
 */
export async function PUT(req: Request) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  const denied = noWrite(g.session.permissions);
  if (denied) return denied;
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That edit could not be read." }, { status: 400 });
  const t = mailTemplate(parsed.data.key);
  if (!t) return NextResponse.json({ error: "Unknown email." }, { status: 404 });
  const problems = overrideProblems(parsed.data.fields, t.fields, t.locked, allowedPlaceholders(t));
  if (problems.length) return NextResponse.json({ error: "Fix the highlighted texts.", problems }, { status: 400 });

  const fields = toOverride(parsed.data.fields, t.fields);
  const changed = Object.keys(fields);
  const o = schema.mailTemplateOverrides;
  await getDb().transaction(async (tx) => {
    let removed = false;
    if (changed.length) {
      await tx
        .insert(o)
        .values({ templateKey: t.key, fields, updatedBy: g.session.uid, updatedAt: new Date() })
        .onConflictDoUpdate({ target: o.templateKey, set: { fields, updatedBy: g.session.uid, updatedAt: new Date() } });
    } else removed = (await tx.delete(o).where(eq(o.templateKey, t.key)).returning({ key: o.templateKey })).length > 0;
    if (changed.length || removed)
      await recordAdminAudit(tx, { adminId: g.session.uid, action: changed.length ? "mail_template.update" : "mail_template.reset", targetType: "mail_template", targetId: t.key, meta: { templateKey: t.key, fields: changed } }, { strict: true });
  });
  clearOverrideCache();
  return NextResponse.json({ ok: true, edited: changed });
}

/** Reset to default: the saved words go; the next send uses the default again. */
export async function DELETE(req: Request) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  const denied = noWrite(g.session.permissions);
  if (denied) return denied;
  const parsed = resetSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Which email?" }, { status: 400 });
  const t = mailTemplate(parsed.data.key);
  if (!t) return NextResponse.json({ error: "Unknown email." }, { status: 404 });
  const o = schema.mailTemplateOverrides;
  await getDb().transaction(async (tx) => {
    const gone = await tx.delete(o).where(eq(o.templateKey, t.key)).returning({ fields: o.fields });
    await recordAdminAudit(tx, { adminId: g.session.uid, action: "mail_template.reset", targetType: "mail_template", targetId: t.key, meta: { templateKey: t.key, fields: Object.keys(gone[0]?.fields ?? {}) } }, { strict: true });
  });
  clearOverrideCache();
  return NextResponse.json({ ok: true });
}
