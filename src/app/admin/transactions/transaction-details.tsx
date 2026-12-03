"use client";

import { useState } from "react";
import { Eye } from "lucide-react";

import { DialogExport } from "@/components/admin/dialog-export";
import { PersonLine } from "@/components/admin/person-line";
import { StatusBadge } from "@/components/admin/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Everything the dialog prints, already formatted on the server (money, India date and time). */
export type TxDetail = {
  amount: string;
  /** Money back on an employer order, when any. */
  refunded: string | null;
  status: string;
  statusLabel: string;
  needsReview: boolean;
  txId: string;
  reference: string;
  date: string;
  time: string;
  type: "Credit" | "Debit";
  source: string;
  description: string;
  company: string;
  intern: string | null;
  internEmail: string | null;
  internPhone: string | null;
  method: string;
  /** Employer payments: what it is and how its hires came; null otherwise. */
  kind: string | null;
  channel: string | null;
  /** The promo audit and the GST on the discounted net, as labelled rows (lib/admin/payment-audit); null for a payout. */
  audit: { label: string; value: string }[] | null;
  /** A link to the invoice viewer, or why there is none; null when this kind of row has no invoice. */
  invoice: { href: string; reason: null } | { href: null; reason: string } | null;
};

const TRIGGER =
  "apple-spring inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium text-foreground hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11";

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-[0.8125rem] text-text-subtle">{label}</dt>
      <dd className="mt-0.5 min-w-0 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

/** The dialog's fields, in the order it prints them: what the Export button writes. */
function fieldRows(tx: TxDetail): { field: string; value: string }[] {
  const rows: { field: string; value: string | null | undefined }[] = [
    { field: "Amount", value: tx.amount },
    { field: "Refunded", value: tx.refunded },
    { field: "Status", value: tx.statusLabel },
    { field: "Needs review", value: tx.needsReview ? "Yes" : null },
    { field: "Transaction ID", value: tx.txId },
    { field: "Reference ID", value: tx.reference || "-" },
    { field: "Date", value: tx.date },
    { field: "Time", value: tx.time },
    { field: "Type", value: tx.type },
    { field: "Source", value: tx.source },
    { field: "Description", value: tx.description },
    { field: "Company", value: tx.company },
    { field: "Intern", value: tx.intern },
    { field: "Intern email", value: tx.intern ? tx.internEmail || "No email" : null },
    { field: "Intern phone", value: tx.intern ? tx.internPhone || "No phone" : null },
    { field: "Payment method", value: tx.method },
    { field: "Type", value: tx.kind },
    { field: "Channel", value: tx.channel },
    ...(tx.audit ?? []).map((e) => ({ field: e.label, value: e.value })),
    { field: "Invoice", value: tx.invoice ? (tx.invoice.href ? "Available" : tx.invoice.reason) : null },
  ];
  return rows.filter((r): r is { field: string; value: string } => Boolean(r.value));
}

const FIELD_COLUMNS = [
  { header: "Field", value: (r: { field: string; value: string }) => r.field },
  { header: "Value", value: (r: { field: string; value: string }) => r.value },
];

/** The row's "View details": one transaction in full, the old dialog's fields in the old order. */
export function TransactionDetails({ tx }: { tx: TxDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={TRIGGER} aria-haspopup="dialog">
        <Eye className="size-4" aria-hidden />
        View details
        <span className="sr-only"> for {tx.txId}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="pr-10">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <DialogTitle>Transaction details</DialogTitle>
                <DialogDescription className="mt-1.5">Everything recorded for this transaction.</DialogDescription>
              </div>
              <DialogExport name={`transaction-${tx.txId}`} rows={fieldRows(tx)} columns={FIELD_COLUMNS} />
            </div>
          </DialogHeader>

          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div>
              <p className="text-[0.8125rem] text-text-subtle">Amount</p>
              <p className="nums text-3xl font-semibold tracking-tight text-foreground">{tx.amount}</p>
              {tx.refunded ? <p className="nums text-sm text-text-subtle">{tx.refunded} refunded</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge value={tx.status} label={tx.statusLabel} />
              {tx.needsReview ? <StatusBadge tone="danger" label="Needs review" /> : null}
            </div>
          </div>

          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Field label="Transaction ID">
              <span className="nums break-all">{tx.txId}</span>
            </Field>
            <Field label="Reference ID">
              <span className="nums break-all">{tx.reference || "-"}</span>
            </Field>
            <Field label="Date">{tx.date}</Field>
            <Field label="Time">{tx.time}</Field>
            <Field label="Type">{tx.type}</Field>
            <Field label="Source">{tx.source}</Field>
            <Field label="Description" wide>
              {tx.description}
            </Field>
            <Field label="Company">{tx.company}</Field>
            {tx.intern ? <Field label="Intern"><PersonLine name={tx.intern} email={tx.internEmail} phone={tx.internPhone} /></Field> : null}
            <Field label="Payment method" wide>
              {tx.method}
            </Field>
            {tx.kind ? <Field label="Type">{tx.kind}</Field> : null}
            {tx.channel ? <Field label="Channel">{tx.channel}</Field> : null}
            {tx.audit?.map((e) => (
              <Field key={e.label} label={e.label}>
                <span className="nums">{e.value}</span>
              </Field>
            ))}
          </dl>

          {tx.invoice ? (
            tx.invoice.href ? (
              <a href={tx.invoice.href} className="w-fit text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:inline-flex touch:min-h-11 touch:items-center">
                View invoice
              </a>
            ) : (
              <p className="text-sm text-text-subtle">{tx.invoice.reason}</p>
            )
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
