import { NextResponse } from "next/server";
import { z } from "zod";

import { renderEmail } from "@/lib/emails";
import { applyOverride, overrideProblems, toOverride } from "@/lib/mail-templates/core";
import { allowedPlaceholders, mailTemplate } from "@/lib/mail-templates/registry";
import { requireMutation } from "@/lib/guards-mutation";

const bodySchema = z.object({
  key: z.string().min(1).max(120),
  fields: z.record(z.string().max(120), z.string().max(4000)).refine((f) => Object.keys(f).length <= 60),
});

/**
 * Admin › Mails preview: the email as it would go out with these words, filled with the sample's values, in the real
 * locked layout. Saves nothing (reading Mails is enough); texts with a problem show their default and are listed.
 */
export async function POST(req: Request) {
  const g = await requireMutation({ req, roles: ["admin"] });
  if (!g.ok) return g.response;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "That edit could not be read." }, { status: 400 });
  const t = mailTemplate(parsed.data.key);
  if (!t) return NextResponse.json({ error: "Unknown email." }, { status: 404 });
  const problems = overrideProblems(parsed.data.fields, t.fields, t.locked, allowedPlaceholders(t));
  const bad = new Set(problems.map((p) => p.path));
  const ok = Object.fromEntries(Object.entries(parsed.data.fields).filter(([p]) => !bad.has(p)));
  const mail = renderEmail(applyOverride(t.sample, toOverride(ok, t.fields)));
  return NextResponse.json({ subject: mail.subject, html: mail.html, problems });
}
