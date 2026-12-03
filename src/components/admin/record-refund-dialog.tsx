"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";

import { useProgressRouter } from "@/components/layout/navigation-progress";
import { buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { csrfFetch } from "@/lib/client-fetch";
import { formatMoney } from "@/lib/format";
import { DateInput } from "@/components/admin/date-input";

const FIELD = "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm touch:h-11 disabled:opacity-60";
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** "12,500.50" → 1250050 minor units; null when it is not a plain amount with at most two decimals. */
export function toMinor(text: string): number | null {
  const t = text.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const minor = Math.round(Number(t) * 100);
  return minor > 0 ? minor : null;
}

/**
 * Record a refund paid by bank transfer on one employer order. The server checks everything again (permission, cap in
 * a row lock, currency, date); this form only helps. One idempotency key per opening, so a double submit records once.
 */
export function RecordRefundButton({ orderId, currency, leftMinor, party, className }: { orderId: string; currency: string; leftMinor: number; party: string; className: string }) {
  const uid = useId();
  const router = useProgressRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [refundedOn, setRefundedOn] = useState(todayIst());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const cur = currency === "USD" ? "USD" : "INR";
  const m = (minor: number) => formatMoney(minor, cur, { zeroLabel: false });

  function start() {
    setKey(crypto.randomUUID().replace(/-/g, ""));
    setAmount("");
    setReference("");
    setRefundedOn(todayIst());
    setReason("");
    setError(null);
    setOpen(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const minor = toMinor(amount);
    if (minor == null) return setError("Enter an amount above zero, with at most two decimals.");
    if (minor > leftMinor) return setError(`At most ${m(leftMinor)} is left to refund on this order.`);
    setBusy(true);
    setError(null);
    try {
      const res = await csrfFetch(`/api/admin/orders/${encodeURIComponent(orderId)}/refund`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amountMinor: minor, currency: cur, referenceId: reference, refundedOn, reason, idempotencyKey: key }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(res.status === 403 ? "You need permission to change transactions." : body.error ?? "The refund could not be recorded.");
        return;
      }
      setOpen(false);
      setDone(`Refund of ${m(minor)} recorded.`);
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (leftMinor <= 0) return null;
  return (
    <>
      <button type="button" onClick={start} className={className}>
        Record refund
      </button>
      {done ? <span role="status" className="text-sm font-medium text-brand-700">{done}</span> : null}
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-ink-900">Record refund</DialogTitle>
            <DialogDescription className="text-sm text-ink-600">
              {party}: up to <span className="nums font-medium text-ink-900">{m(leftMinor)}</span> left on this order.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-amount`} className="text-sm font-medium text-foreground">
                Amount ({cur === "USD" ? "$" : "₹"})
              </label>
              <input id={`${uid}-amount`} inputMode="decimal" autoComplete="off" required value={amount} onChange={(e) => setAmount(e.target.value)} className={`${FIELD} nums`} disabled={busy} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-ref`} className="text-sm font-medium text-foreground">
                Bank reference
              </label>
              <input id={`${uid}-ref`} required maxLength={64} autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} className={FIELD} disabled={busy} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-date`} className="text-sm font-medium text-foreground">
                Refund date
              </label>
              <DateInput id={`${uid}-date`} required max={todayIst()} value={refundedOn} onChange={(e) => setRefundedOn(e.target.value)} className={FIELD} disabled={busy} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${uid}-reason`} className="text-sm font-medium text-foreground">
                Reason
              </label>
              <textarea id={`${uid}-reason`} required minLength={3} maxLength={300} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FIELD} h-auto py-2`} disabled={busy} />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setOpen(false)} disabled={busy} className={buttonClass({ variant: "light", size: "sm" })}>
                Cancel
              </button>
              <button type="submit" disabled={busy || !reference.trim() || reason.trim().length < 3 || !amount.trim()} className={buttonClass({ variant: "primary", size: "sm" })}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                Record refund
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
