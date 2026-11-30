"use client";

import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { InvoiceLink } from "@/lib/admin/billing/types";
import { csrfFetch } from "@/lib/client-fetch";
import { downloadInvoice } from "@/lib/invoice";

type Doc = { html: string; fileName: string; number: string };

/**
 * The invoice a Billing line opens: the very document the student, employer or college sees (rendered on the server by
 * the same code), previewed in a sandboxed frame (no scripts run in it) with the browser's print-to-PDF download.
 */
export function InvoiceDialog({ link, label, onClose }: { link: Extract<InvoiceLink, { kind: string }>; label: string; onClose: () => void }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    csrfFetch(`/api/admin/billing/invoice?kind=${link.kind}&id=${encodeURIComponent(link.id)}`)
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as Doc & { error?: string };
        if (!live) return;
        if (res.ok) setDoc(body);
        else setError(body.error ?? "The invoice could not be loaded.");
      })
      .catch(() => live && setError("The invoice could not be loaded. Check your connection and try again."));
    return () => {
      live = false;
    };
  }, [link.kind, link.id]);

  async function download() {
    if (!doc) return;
    setBusy(true);
    try {
      await downloadInvoice(doc.html, doc.fileName);
    } catch {
      setError("The PDF could not be generated. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[calc(100%-1rem)] gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{link.kind === "payout" ? "Payment advice" : "Invoice"}</DialogTitle>
          <DialogDescription>{label}{doc ? ` · ${doc.number}` : ""}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{error}</p>
        ) : doc ? (
          <iframe title={`${label} invoice`} sandbox="" srcDoc={doc.html} className="h-[62dvh] w-full rounded-md border border-ink-200 bg-white" />
        ) : (
          <p role="status" className="flex items-center gap-2 py-16 text-sm text-text-subtle">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the invoice
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass({ variant: "outline", size: "md" })}>
            Close
          </button>
          <button type="button" onClick={download} disabled={!doc || busy} className={buttonClass({ variant: "primary", size: "md" })}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
            Download PDF
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
