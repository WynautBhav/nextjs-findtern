import { and, notInArray, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { recordAdminAudit } from "@/lib/admin/audit";
import { AUTO_NOTIFICATION_TYPES } from "@/lib/admin/notification-types";
import { BATCH_KEY, isBatchId } from "@/lib/admin/notification-batch";
import { getDb, schema } from "@/lib/db";
import { requireMutation } from "@/lib/guards-mutation";

/**
 * Undo a send: removes every row of one admin batch. Automatic reminders can never match (their type is excluded
 * and they carry no batch id), so this only ever deletes what staff sent.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const guard = await requireMutation({ req, roles: ["admin"] });
  if (!guard.ok) return guard.response;

  const { batchId } = await params;
  if (!isBatchId(batchId)) return NextResponse.json({ error: "That is not a send we can undo." }, { status: 400 });

  const db = getDb();
  const gone = await db
    .delete(schema.notifications)
    .where(
      and(
        sql`${schema.notifications.data}->>${sql.raw(`'${BATCH_KEY}'`)} = ${batchId}`,
        notInArray(schema.notifications.type, AUTO_NOTIFICATION_TYPES),
      ),
    )
    .returning({ title: schema.notifications.title, type: schema.notifications.type, isRead: schema.notifications.isRead });
  if (gone.length === 0) return NextResponse.json({ error: "Nothing left to undo: it was already removed." }, { status: 404 });

  const alreadyRead = gone.filter((r) => r.isRead).length;
  await recordAdminAudit(db, {
    adminId: guard.session.uid,
    action: "notification.unsend",
    targetType: "notification",
    meta: { batchId, title: gone[0].title, type: gone[0].type, removed: gone.length, alreadyRead },
  });
  return NextResponse.json({ ok: true, removed: gone.length, alreadyRead });
}
