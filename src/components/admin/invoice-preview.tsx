"use client";

import { Download, ExternalLink, Loader2 } from "lucide-react";
import { useState } from "react";

import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadInvoice } from "@/lib/invoice";

export type InvoiceDoc = { html: string; fileName: string };

/** The invoice in its own browser tab (the page's tax-invoice HTML has no scripts; the blob is released after a minute). */
export function openInvoiceInNewTab(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * The in-page invoice preview: the very document the customer gets, in a sandboxed frame (no scripts run in it), with
 * Open in new tab and Download PDF. `extra` carries a page's own action (Resend).
 */
export function InvoicePreviewDialog({
  open,
  onOpenChange,
  label,
  doc,
  error,
  extra,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  doc: InvoiceDoc | null;
  error: string | null;
  extra?: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  async function download() {
    if (!doc) return;
    setBusy(true);
    setPdfError(null);
    try {
      await downloadInvoice(doc.html, doc.fileName);
    } catch {
      setPdfError("The PDF could not be generated. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const shown = error ?? pdfError;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-1rem)] gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Invoice</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        {shown ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{shown}</p> : null}
        {doc ? (
          <iframe title={`Invoice for ${label}`} sandbox="" srcDoc={doc.html} className="h-[62dvh] w-full rounded-md border border-ink-200 bg-white" />
        ) : error ? null : (
          <p role="status" className="flex items-center gap-2 py-16 text-sm text-text-subtle">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the invoice
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {extra}
          <button type="button" onClick={() => doc && openInvoiceInNewTab(doc.html)} disabled={!doc} className={buttonClass({ variant: "outline", size: "md" })}>
            <ExternalLink className="size-4" aria-hidden />
            Open in new tab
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
