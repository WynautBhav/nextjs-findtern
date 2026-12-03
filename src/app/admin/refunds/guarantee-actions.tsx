"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";

import { FILTER_BUTTON, FilterField } from "@/components/admin/filter-controls";
import { PersonLine } from "@/components/admin/person-line";
import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadCsv } from "@/lib/admin/csv";
import { guaranteeRefundColumns, type GuaranteeRefundRow } from "@/lib/admin/guarantee-refunds";
import { csrfFetch } from "@/lib/client-fetch";
import { formatMoney } from "@/lib/format";

/** CSV of every row the current view and search keep, not just this page. */
export function GuaranteeCsvButton({ rows }: { rows: GuaranteeRefundRow[] }) {
  return (
    <FilterField>
      <button type="button" onClick={() => downloadCsv("guarantee-refunds", rows, guaranteeRefundColumns())} className={FILTER_BUTTON}>
        <Download className="size-4" aria-hidden />
        Export CSV
      </button>
    </FilterField>
  );
}

/**
 * Starts a guarantee refund: asks the server to create the refund row (it recomputes what is owed and refuses anything else),
 * then sends it through the same initiate step as every other refund. A second click or a second admin cannot send it twice.
 */
export function GuaranteeRefundButton({ internId, name, email, phone, amountMinor, currency }: { internId: string; name: string; email?: string | null; phone?: string | null; amountMinor: number; currency: string }) {
  const router = useProgressRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = formatMoney(amountMinor, currency, { zeroLabel: false });

  async function send() {
    setBusy(true);
    setError(null);
    const created = await csrfFetch("/api/admin/refunds/guarantee", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ internId, amountMinor }),
    }).catch(() => null);
    const made = (await created?.json().catch(() => null)) as { refundId?: string; error?: string } | null;
    if (!created?.ok || !made?.refundId) {
      setBusy(false);
      setError(made?.error ?? "Could not start the refund.");
      return;
    }
    const sent = await csrfFetch(`/api/admin/refunds/${encodeURIComponent(made.refundId)}/initiate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": `ui:${made.refundId}:${crypto.randomUUID()}` },
      body: JSON.stringify({ confirm: true, amountMinor }),
    }).catch(() => null);
    const out = (await sent?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!sent?.ok) {
      setError(out?.error ?? "Razorpay did not take the refund.");
      router.refresh();
      return;
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <button type="button" className={buttonClass({ variant: "primary", size: "sm" })} onClick={() => { setError(null); setOpen(true); }}>
        Refund {money}
      </button>
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund {money}?</DialogTitle>
            <DialogDescription>
              The 6-month guarantee window for this student has closed with no placement. {money} goes back to the original payment method. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <PersonLine name={name} email={email} phone={phone} className="rounded-md border border-ink-200 px-3 py-2 text-sm" />
          <p role="alert" className={error ? "text-sm font-medium text-danger" : "sr-only"}>{error}</p>
          <DialogFooter>
            <button type="button" disabled={busy} className={buttonClass({ variant: "outline" })} onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" disabled={busy} className={buttonClass({ variant: "primary" })} onClick={send}>
              {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
              Confirm refund
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
