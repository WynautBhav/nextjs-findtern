"use client";

import { useState } from "react";
import { Loader2, Undo2 } from "lucide-react";

import { useProgressRouter } from "@/components/layout/navigation-progress";
import { useConfirm } from "@/components/app/use-confirm";
import { buttonClass } from "@/components/ui/button";
import { undoWarning } from "@/lib/admin/notification-batch";
import { csrfFetch } from "@/lib/client-fetch";

export type UndoResult = { ok: true; removed: number; alreadyRead: number } | { ok: false; error: string };

/** Removes one send's notifications from every inbox. */
export async function undoNotificationBatch(batchId: string): Promise<UndoResult> {
  try {
    const res = await csrfFetch(`/api/admin/notifications/${encodeURIComponent(batchId)}`, { method: "DELETE" });
    const body = (await res.json().catch(() => ({}))) as { error?: string; removed?: number; alreadyRead?: number };
    if (!res.ok) return { ok: false, error: body.error ?? "Could not undo the send." };
    return { ok: true, removed: body.removed ?? 0, alreadyRead: body.alreadyRead ?? 0 };
  } catch {
    return { ok: false, error: "Could not undo the send." };
  }
}

/** "Undo send" on one line of Recently sent: confirms with the inbox and read counts, then refreshes the list. */
export function UndoSendButton({ batchId, title, count, read }: { batchId: string; title: string; count: number; read: number }) {
  const router = useProgressRouter();
  const { ask, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo() {
    setError(null);
    const ok = await ask({ title: `Undo "${title}"?`, body: undoWarning(count, read), confirmLabel: "Undo send" });
    if (!ok) return;
    setBusy(true);
    const res = await undoNotificationBatch(batchId);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      {dialog}
      <button type="button" onClick={undo} disabled={busy} className={buttonClass({ variant: "outline", size: "sm", className: "rounded-full" })}>
        {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Undo2 className="size-4" aria-hidden />}
        Undo send
      </button>
      {error ? (
        <span role="alert" className="text-xs font-medium text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
