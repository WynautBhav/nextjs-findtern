import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { activeProject } from "@/lib/admin/scope";
import { getDb, schema } from "@/lib/db";
import { isForeignKeyViolation } from "@/lib/db/integrity";
import { scopeValue } from "@/lib/db/schema";
import { STATES } from "@/lib/data/districts";
import { requireMutation } from "@/lib/guards-mutation";
import { assertProjectActionable } from "@/lib/projects/takedown-guard-server";
import { revalidatePublicRoles } from "@/lib/projects/revalidate-public";
import { editBlockedReason } from "@/lib/projects/transition";
import { projectNameIssue } from "@/lib/project-name";
import {
  CLOSED_PROJECT_STATUS,
  MAX_PROJECT_SKILLS,
  isProjectOpen,
  preferredLocationsToSave,
  projectLocationsError,
  projectPlaceError,
  projectSkillsError,
  resolveProjectSkills,
} from "@/lib/project-locations";

const bodySchema = z.object({
  projectName: z.string().trim().min(2, "Project name must be at least 2 characters.").optional(),
  // Legacy: 4 to 7 skills (EMH-13; bug sheet 7 S1 r80). An older project
  // with fewer may resave its own list (checked below).
  skills: z
    .array(z.string().trim().min(1))
    .max(MAX_PROJECT_SKILLS, `A project can have at most ${MAX_PROJECT_SKILLS} skills.`)
    .optional(),
  scopeOfWork: z.string().optional(),
  fullTimeOffer: z.boolean().optional(),
  locationType: z.enum(["remote", "hybrid", "onsite"]).optional(),
  preferredLocations: z.array(z.string()).optional(),
  pincode: z.string().optional(),
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  timezone: z.string().optional(),
  // Closing writes the legacy "inactive" (EMH-03); "closed" and "archived"
  // are accepted from older clients and stored as "inactive" too.
  status: z.enum(["active", "closed", "inactive", "archived"]).optional(),
});

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["employer"] });
  if (!guard.ok) return guard.response;
  // Before the body is read: a taken-down project answers 409 whatever the request says.
  const td = await assertProjectActionable(id, guard.session.uid);
  if (!td.ok) return td.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });

  const db = getDb();
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (project.employerId !== guard.session.uid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const d = { ...parsed.data };
  // Lifecycle: canonical rows move only through /transition. Legacy rows
  // (active / inactive / archived) keep the old status toggle.
  const legacyRow = ["active", "inactive", "archived"].includes(String(project.status ?? "").trim().toLowerCase());
  if (d.status && !legacyRow) {
    return NextResponse.json({ error: "Use the lifecycle actions to change a project's status." }, { status: 400 });
  }
  const current = project as Record<string, unknown>;
  const changed = (Object.keys(d) as string[]).filter((k) => {
    if (k === "status") return false;
    const next = (d as Record<string, unknown>)[k];
    return next !== undefined && JSON.stringify(next) !== JSON.stringify(current[k] ?? null);
  });
  // A legacy row's status toggle (close or reopen) is not an edit.
  const blocked = legacyRow && d.status ? null : editBlockedReason(project.status, changed);
  if (blocked) return NextResponse.json({ error: blocked, code: "project_not_editable" }, { status: 409 });
  if (d.skills) {
    if (d.skills.length > MAX_PROJECT_SKILLS) return NextResponse.json({ error: `A project can have at most ${MAX_PROJECT_SKILLS} skills.` }, { status: 400 });
    const skillsProblem = projectSkillsError(d.skills, (project.skills as string[] | null) ?? []);
    if (skillsProblem) return NextResponse.json({ error: skillsProblem }, { status: 400 });
    // From the shared list only; skills the project already has stay as they are.
    const picked = resolveProjectSkills(d.skills, (project.skills as string[] | null) ?? []);
    if (picked.error) return NextResponse.json({ error: picked.error }, { status: 400 });
    d.skills = picked.skills;
  }
  // Stored under the legacy key (DB-09). An unchanged legacy value the three
  // options don't cover ("not-sure") may resave as it is.
  if (d.scopeOfWork !== undefined && d.scopeOfWork !== project.scopeOfWork) {
    const scope = scopeValue(d.scopeOfWork);
    if (!scope) return NextResponse.json({ error: "Pick a scope of work." }, { status: 400 });
    d.scopeOfWork = scope;
  }
  // On-site and hybrid need an Indian city and state (EMH-14, EMH-48),
  // checked when the work mode or the place changes in this edit, so closing
  // or renaming an older project with a free-text place still works.
  if (d.locationType !== undefined || d.city !== undefined || d.state !== undefined) {
    const next = {
      locationType: d.locationType ?? project.locationType,
      city: d.city !== undefined ? d.city : project.city,
      state: d.state !== undefined ? d.state : project.state,
    };
    const placeUnchanged =
      (next.city ?? "").trim() === (project.city ?? "").trim() &&
      (next.state ?? "").trim() === (project.state ?? "").trim() &&
      next.locationType === project.locationType;
    const placeProblem = placeUnchanged ? null : projectPlaceError(next, STATES);
    if (placeProblem) return NextResponse.json({ error: placeProblem }, { status: 400 });
    if (next.locationType === "remote") {
      d.city = null;
      d.state = null;
    }
  }
  // A remote project has no work location: whatever is sent (or left from before a switch to remote) saves as none.
  if ((d.locationType ?? project.locationType) === "remote" && (d.preferredLocations !== undefined || d.locationType !== undefined)) {
    d.preferredLocations = preferredLocationsToSave("remote", d.preferredLocations);
  }
  if (d.status && d.status !== "active") d.status = CLOSED_PROJECT_STATUS;

  // At most three preferred locations, except that a project saved under the
  // old limit of five may resave the places it already has.
  if (d.preferredLocations) {
    const locationProblem = projectLocationsError(d.preferredLocations, project.preferredLocations ?? []);
    if (locationProblem) return NextResponse.json({ error: locationProblem }, { status: 400 });
  }

  // Project names are unique per employer, ignoring case (legacy R:10740).
  if (parsed.data.projectName) {
    // Only a rename is judged: an older project with a "bad" name still saves.
    if (parsed.data.projectName.trim().toLowerCase() !== project.projectName.trim().toLowerCase()) {
      const [owner] = await db
        .select({ companyName: schema.employers.companyName })
        .from(schema.employers)
        .where(eq(schema.employers.id, project.employerId))
        .limit(1);
      const nameProblem = projectNameIssue(parsed.data.projectName, owner?.companyName);
      if (nameProblem) return NextResponse.json({ error: nameProblem }, { status: 400 });
    }
    const [clash] = await db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.employerId, project.employerId),
          ne(schema.projects.id, id),
          sql`lower(trim(${schema.projects.projectName})) = ${parsed.data.projectName.trim().toLowerCase()}`,
        ),
      )
      .limit(1);
    if (clash) return NextResponse.json({ error: "You already have a project with that name." }, { status: 409 });
  }
  // At least one project stays active (legacy R:10757): the candidate pool
  // and shortlist need one to work against.
  if (d.status && d.status !== "active" && isProjectOpen(project.status, project.takenDownAt)) {
    const [otherActive] = await db
      .select({ id: schema.projects.id })
      .from(schema.projects)
      .where(
        and(
          eq(schema.projects.employerId, project.employerId),
          ne(schema.projects.id, id),
          isNull(schema.projects.takenDownAt),
          activeProject(),
        ),
      )
      .limit(1);
    if (!otherActive) {
      return NextResponse.json({ error: "Keep at least one project active - open another before closing this one." }, { status: 409 });
    }
  }

  await db.update(schema.projects).set({ ...d, updatedAt: new Date() }).where(eq(schema.projects.id, id));
  revalidatePublicRoles();
  return NextResponse.json({ ok: true });
}

/** Delete a project that never got as far as an interview or a proposal. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guard = await requireMutation({ req, roles: ["employer"] });
  if (!guard.ok) return guard.response;

  const db = getDb();
  const [project] = await db.select().from(schema.projects).where(eq(schema.projects.id, id)).limit(1);
  if (!project) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (project.employerId !== guard.session.uid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const td = await assertProjectActionable(id, guard.session.uid);
  if (!td.ok) return td.response;
  // Deleting and re-posting would undo an admin takedown and orphan its audit row.
  if (project.takenDownAt) {
    return NextResponse.json({ error: "Findtern took this listing down. Contact support." }, { status: 409 });
  }

  // Legacy rule (routes.ts:10810-10846): any offer blocks, but a meeting only
  // while it is open or once a time was picked. Cancelled or expired invites
  // that never got a slot don't keep a project alive.
  const [[interview], [proposal]] = await Promise.all([
    db
      .select({ id: schema.interviews.id })
      .from(schema.interviews)
      .where(
        and(
          eq(schema.interviews.projectId, id),
          or(
            inArray(schema.interviews.status, ["pending", "scheduled", "waiting"]),
            isNotNull(schema.interviews.selectedSlot),
          ),
        ),
      )
      .limit(1),
    db.select({ id: schema.proposals.id }).from(schema.proposals).where(eq(schema.proposals.projectId, id)).limit(1),
  ]);
  if (interview || proposal) {
    return NextResponse.json(
      {
        error: proposal
          ? "This project has offers linked to it, so it can be closed but not deleted."
          : "This project has meetings linked to it, so it can be closed but not deleted.",
      },
      { status: 409 },
    );
  }
  // Cart items and saved copies go with it; past meetings keep their row with no project (foreign keys, migration 0061).
  try {
    await db.transaction(async (tx) => {
      await tx.delete(schema.employerCartItems).where(eq(schema.employerCartItems.projectId, id));
      await tx.delete(schema.internSavedProjects).where(eq(schema.internSavedProjects.projectId, id));
      await tx.delete(schema.projects).where(eq(schema.projects.id, id));
    });
  } catch (e) {
    if (isForeignKeyViolation(e)) return NextResponse.json({ error: "This project has records linked to it, so it can be closed but not deleted." }, { status: 409 });
    throw e;
  }
  revalidatePublicRoles();
  return NextResponse.json({ ok: true });
}
