"use client";

import { useState } from "react";
import { FileText } from "lucide-react";

import { InvoiceDialog } from "@/app/admin/billing/invoice-dialog";
import type { InvoiceLink } from "@/lib/admin/billing/types";

/**
 * A row's invoice (or, for a paid payout, the payment advice) opened in place with Download PDF. It loads the document
 * from the Billing invoice route, which renders it with the same builder the intern, employer or college sees (one
 * template), so any finance row can offer it without a second renderer.
 */
export function RowInvoiceButton({ link, label, text, className }: { link: Extract<InvoiceLink, { kind: string }>; label: string; text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={className}>
        <FileText className="size-3.5 shrink-0" aria-hidden />
        {text}
        <span className="sr-only"> for {label}</span>
      </button>
      {open ? <InvoiceDialog link={link} label={label} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
