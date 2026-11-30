import { NextResponse } from "next/server";

import { tryPublicOrigin } from "@/lib/origin";
import { requireCollegeMutation } from "@/lib/college/guard";
import { driveInput, drivePastDateProblem, driveShareUrl } from "@/lib/college/drive-input";
import { generateDriveToken } from "@/lib/college/tokens";
import { invitesToSend, prepareInvited, withUnsent } from "@/lib/college/drive-invite";
import { sendAndRecordInvites } from "@/lib/college/drive-invite-send";
import { getDb, schema } from "@/lib/db";
import { blockedInvites } from "@/lib/college/drive-overlap";

/** Create a drive. The link comes back here and is re-derived for the officer from the stored key (never stored itself). */
export async function POST(req: Request) {
  const g = await requireCollegeMutation(req, "drive:create");
  if (!g.ok) return g.response;
  const parsed = driveInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the drive details" }, { status: 400 });
  }
  // A new drive says who it is for. "any" is only what drives made before the label existed read as.
  if (!parsed.data.audience || parsed.data.audience === "any") return NextResponse.json({ error: "Pick Tech or Non-tech for this drive.", field: "audience" }, { status: 400 });
  const past = drivePastDateProblem(parsed.data);
  if (past) return NextResponse.json({ error: past.error, field: past.path }, { status: 400 });
  // One drive at a time: no invited company may already be in an overlapping drive (owner, 24 Nov).
  const [blocked] = await blockedInvites(getDb(), { collegeId: g.ctx.college.id, driveId: null, w: parsed.data, emails: (parsed.data.invitedEmployers ?? []).map((i) => i.email) });
  if (blocked) return NextResponse.json({ error: blocked.error, field: "invitedEmployers" }, { status: 409 });
  const { token, hash, key } = generateDriveToken();
  // Every invited company is unsent until its mail goes out (recorded below), so a held-back one is retried on a later save.
  const list = prepareInvited(parsed.data.invitedEmployers ?? [], null);
  const toSend = invitesToSend([], list);
  const [drive] = await getDb()
    .insert(schema.collegeDrives)
    .values({ ...parsed.data, description: parsed.data.description ?? "", eligibility: parsed.data.eligibility ?? {}, includeUserIds: parsed.data.includeUserIds ?? [], excludeUserIds: parsed.data.excludeUserIds ?? [], invitedEmployers: withUnsent(list, toSend.map((i) => i.email)), collegeId: g.ctx.college.id, tokenHash: hash, linkKey: key, createdBy: g.ctx.admin.id })
    .returning({ id: schema.collegeDrives.id });
  // After the commit: each invited company is emailed (and alerted in its app if it has an account).
  const { title, startsAt, endsAt } = parsed.data;
  const kind = parsed.data.kind ?? "internship";
  const invites = await sendAndRecordInvites({ id: drive.id, title, kind, startsAt, endsAt, tokenHash: hash }, g.ctx.college.id, g.ctx.college.name, list, toSend);
  return NextResponse.json({ id: drive.id, url: driveShareUrl(tryPublicOrigin(), token), invites }, { status: 201 });
}
