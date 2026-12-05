import type { Metadata } from "next";

import { MailsEditor, type MailRow } from "@/components/admin/mails-editor";
import { AdminLoadError, AdminPageHeader, Panel } from "@/components/admin/panel";
import { canWrite } from "@/lib/admin/permissions";
import { getSession } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import type { TemplateOverride } from "@/lib/mail-templates/core";
import { mailTemplates } from "@/lib/mail-templates/registry";

export const metadata: Metadata = { title: "Mails | Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Admin › Publishing › Mails (owner brief, 5 Dec 2026): every automated email, by who receives it and why, with its words
 * editable and its layout locked. What a field shows is what the next send uses: the saved words while they still fit
 * the default they were written on, else the default (and the field says the saved words stopped fitting).
 */
export default async function MailsPage() {
  const session = await getSession();
  let saved: Map<string, { fields: TemplateOverride; updatedAt: Date }> | null = null;
  try {
    const o = schema.mailTemplateOverrides;
    const rows = await getDb().select({ key: o.templateKey, fields: o.fields, updatedAt: o.updatedAt }).from(o);
    saved = new Map(rows.map((r) => [r.key, { fields: r.fields ?? {}, updatedAt: r.updatedAt }]));
  } catch (e) {
    console.error("[admin/mails] load", e);
  }

  const rows: MailRow[] = mailTemplates().map((t) => {
    const s = saved?.get(t.key);
    const current: Record<string, string> = { ...t.fields };
    const stale: string[] = [];
    for (const [path, ov] of Object.entries(s?.fields ?? {})) {
      if (t.fields[path] === ov.base && !t.locked.includes(path)) current[path] = ov.text;
      else stale.push(path);
    }
    return {
      key: t.key,
      title: t.title,
      role: t.role,
      context: t.context,
      trigger: t.trigger,
      defaults: t.fields,
      current,
      locked: t.locked,
      vars: t.vars,
      stale,
      edited: Object.keys(current).some((p) => current[p] !== t.fields[p]),
      savedAt: s ? s.updatedAt.toISOString() : null,
    };
  });

  return (
    <div className="container-page section-y">
      <AdminPageHeader title="Mails" subtitle={`${rows.length} automated emails · ${rows.filter((r) => r.edited).length} with edited words`} />
      {saved ? (
        <MailsEditor rows={rows} canEdit={canWrite(session?.permissions, "/admin/mails")} />
      ) : (
        <Panel>
          <AdminLoadError what="the saved email words" retryHref="/admin/mails" />
        </Panel>
      )}
    </div>
  );
}
