"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Loader2 } from "lucide-react";

import { useProgressRouter } from "@/components/layout/navigation-progress";
import { AdminEmpty, Panel, PanelHeader } from "@/components/admin/panel";
import { StatusBadge } from "@/components/admin/status-badge";
import { buttonClass } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SurplusRow } from "@/lib/admin/employer-credits-load";
import { csrfFetch } from "@/lib/client-fetch";
import { formatMoney } from "@/lib/format";
import { DateInput } from "@/components/admin/date-input";

const FIELD =
  "h-10 w-full rounded-md border border-ink-300 bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 md:text-sm touch:h-11 disabled:opacity-60";
const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(),
  );
const hours = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

type Pending = { row: SurplusRow; action: "refund" | "dismiss" };

/**
 * Billing > Employer: paid months approved with fewer hours than were paid for (lib/employer-credit.ts). Roll over
 * puts the amount on the company's next payment; Refund records a manual refund on the order that paid the month;
 * Dismiss needs a reason. Rolled-over credit not yet used stays listed until a payment uses it.
 */
export function SurplusPanel({
  rows,
  mayWrite,
}: {
  rows: SurplusRow[];
  mayWrite: boolean;
}) {
  const uid = useId();
  const router = useProgressRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [dialog, setDialog] = useState<Pending | null>(null);
  const [reference, setReference] = useState("");
  const [refundedOn, setRefundedOn] = useState(todayIst());
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = rows.filter((r) => r.status === "pending");
  const sum = (cur: "INR" | "USD") =>
    pending
      .filter((r) => r.currency === cur)
      .reduce((s, r) => s + r.amountMinor, 0);
  const m = (minor: number, cur: string) =>
    formatMoney(minor, cur === "USD" ? "USD" : "INR", { zeroLabel: false });

  async function send(
    row: SurplusRow,
    body: Record<string, unknown>,
  ): Promise<string | null> {
    setBusy(row.id);
    try {
      const res = await csrfFetch(
        `/api/admin/billing/credits/${encodeURIComponent(row.id)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        return res.status === 403
          ? "You need permission to change transactions."
          : (data.error ?? "That did not save. Try again.");
      router.refresh();
      return null;
    } catch {
      return "Couldn't reach the server. Check your connection and try again.";
    } finally {
      setBusy(null);
    }
  }

  async function rollOver(row: SurplusRow) {
    setNotice(null);
    const err = await send(row, { action: "rollover" });
    setNotice(
      err
        ? { ok: false, text: err }
        : {
            ok: true,
            text: `${m(row.amountMinor, row.currency)} comes off ${row.companyName}'s next payment.`,
          },
    );
  }

  function open(row: SurplusRow, action: Pending["action"]) {
    setDialog({ row, action });
    setReference("");
    setRefundedOn(todayIst());
    setReason("");
    setError(null);
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!dialog) return;
    const { row, action } = dialog;
    const err = await send(
      row,
      action === "refund"
        ? {
            action,
            referenceId: reference,
            refundedOn,
            ...(reason.trim() ? { reason } : {}),
          }
        : { action, reason },
    );
    if (err) return setError(err);
    setDialog(null);
    setNotice({
      ok: true,
      text:
        action === "refund"
          ? `Refund of ${m(row.amountMinor, row.currency)} recorded for ${row.companyName}.`
          : "Surplus dismissed.",
    });
  }

  const totals = [
    sum("INR") > 0 ? m(sum("INR"), "INR") : null,
    sum("USD") > 0 ? m(sum("USD"), "USD") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  function actions(r: SurplusRow) {
    return r.status === "pending" && mayWrite ? (
      <span className="inline-flex flex-wrap justify-end gap-1.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => rollOver(r)}
          className={buttonClass({ variant: "primary", size: "sm" })}
        >
          {busy === r.id ? (
            <Loader2
              className="size-4 animate-spin motion-reduce:animate-none"
              aria-hidden
            />
          ) : null}
          Roll over
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => open(r, "refund")}
          className={buttonClass({ variant: "outline", size: "sm" })}
        >
          Refund
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => open(r, "dismiss")}
          className={buttonClass({ variant: "light", size: "sm" })}
        >
          Dismiss
        </button>
      </span>
    ) : r.status === "rolled_over" ? (
      <span className="text-xs text-text-subtle">Off the next payment</span>
    ) : null;
  }

  return (
    <Panel>
      <PanelHeader
        title="Timesheet surplus"
        description={
          pending.length
            ? `${pending.length} to decide${totals ? `: ${totals}` : ""}.`
            : "Paid months approved with fewer hours than were paid for."
        }
      />
      <p
        role="status"
        aria-live="polite"
        className={
          notice
            ? `px-5 pb-2 text-sm font-medium ${notice.ok ? "text-success" : "text-danger"}`
            : "sr-only"
        }
      >
        {notice?.text}
      </p>
      {rows.length === 0 ? (
        <AdminEmpty
          title="Nothing to decide"
          body="A row appears when a company approves a paid month with fewer hours than it paid for."
        />
      ) : (
        <>
          {/* Phone: one card per surplus, every fact and the same three actions. */}
          <ul className="divide-y divide-ink-200 lg:hidden">
            {rows.map((r) => (
              <li key={r.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={`/admin/companies/${r.employerId}?tab=payments`}
                      className="font-medium text-brand-700 hover:underline"
                    >
                      {r.companyName}
                    </Link>
                    <p className="text-sm text-text-subtle">
                      {r.internName} · {r.month}
                    </p>
                  </div>
                  <StatusBadge
                    value={r.status === "pending" ? "pending" : "Rolled over"}
                  />
                </div>
                <p className="nums text-sm">
                  <span className="font-semibold text-ink-900">
                    {m(r.amountMinor, r.currency)}
                  </span>
                  {r.gstMinor > 0 ? (
                    <span className="text-text-subtle">
                      {" "}
                      incl. GST {m(r.gstMinor, r.currency)}
                    </span>
                  ) : null}
                  <span className="text-text-subtle">
                    {" "}
                    · {hours(r.hoursPaid)} h paid, {hours(r.hoursWorked)} h
                    worked
                  </span>
                </p>
                {actions(r)}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">
                Timesheet surplus by company
              </caption>
              <thead className="text-xs text-text-subtle">
                <tr>
                  <th scope="col" className="p-3 font-medium">
                    Company
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Intern
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Month
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Hours paid
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Hours worked
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Surplus
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-t border-ink-200 align-middle"
                  >
                    <td className="p-3">
                      <Link
                        href={`/admin/companies/${r.employerId}?tab=payments`}
                        className="font-medium text-brand-700 hover:underline"
                      >
                        {r.companyName}
                      </Link>
                    </td>
                    <td className="p-3">
                      {r.internId ? (
                        <Link
                          href={`/admin/interns/${r.internId}`}
                          className="hover:underline"
                        >
                          {r.internName}
                        </Link>
                      ) : (
                        r.internName
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap">{r.month}</td>
                    <td className="nums p-3 text-right">
                      {hours(r.hoursPaid)}
                    </td>
                    <td className="nums p-3 text-right">
                      {hours(r.hoursWorked)}
                    </td>
                    <td className="nums p-3 text-right">
                      <span className="font-semibold text-ink-900">
                        {m(r.amountMinor, r.currency)}
                      </span>
                      {r.gstMinor > 0 ? (
                        <span className="block text-xs text-text-subtle">
                          incl. GST {m(r.gstMinor, r.currency)}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-3">
                      <StatusBadge
                        value={
                          r.status === "pending" ? "pending" : "Rolled over"
                        }
                      />
                    </td>
                    <td className="p-3 text-right">{actions(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Dialog
        open={dialog !== null}
        onOpenChange={(o) => !o && busy === null && setDialog(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-ink-900">
              {dialog?.action === "refund"
                ? "Refund surplus"
                : "Dismiss surplus"}
            </DialogTitle>
            <DialogDescription className="text-sm text-ink-600">
              {dialog
                ? `${dialog.row.companyName}, ${dialog.row.month}: ${m(dialog.row.amountMinor, dialog.row.currency)}.`
                : ""}
              {dialog?.action === "refund"
                ? " Recorded on the order that paid this month."
                : ""}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={confirm} className="space-y-4" noValidate>
            {dialog?.action === "refund" ? (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${uid}-ref`}
                    className="text-sm font-medium text-foreground"
                  >
                    Bank reference
                  </label>
                  <input
                    id={`${uid}-ref`}
                    required
                    maxLength={64}
                    autoComplete="off"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className={FIELD}
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${uid}-date`}
                    className="text-sm font-medium text-foreground"
                  >
                    Refund date
                  </label>
                  <DateInput
                    id={`${uid}-date`}
                    required
                    max={todayIst()}
                    value={refundedOn}
                    onChange={(e) => setRefundedOn(e.target.value)}
                    className={FIELD}
                  />
                </div>
              </>
            ) : null}
            <div className="space-y-1.5">
              <label
                htmlFor={`${uid}-reason`}
                className="text-sm font-medium text-foreground"
              >
                {dialog?.action === "refund" ? "Note (optional)" : "Reason"}
              </label>
              <textarea
                id={`${uid}-reason`}
                maxLength={300}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className={`${FIELD} h-auto py-2`}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialog(null)}
                disabled={busy !== null}
                className={buttonClass({ variant: "light", size: "sm" })}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  busy !== null ||
                  (dialog?.action === "refund"
                    ? !reference.trim()
                    : reason.trim().length < 3)
                }
                className={buttonClass({ variant: "primary", size: "sm" })}
              >
                {busy ? (
                  <Loader2
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : null}
                {dialog?.action === "refund" ? "Record refund" : "Dismiss"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
