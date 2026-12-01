import Link from "next/link";
import { Fragment } from "react";
import { ChevronRight } from "lucide-react";

import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { formatMoney } from "@/lib/format";
import type {
  Alert,
  FinanceOverview,
  Metric,
} from "@/lib/admin/finance/contract";
import { istMonthLabel } from "@/lib/admin/revenue";
import { cn } from "@/lib/utils";

/** ₹ whole rupees for the dashboard (the lists carry the paise). */
export const rupees = (minor: number) =>
  formatMoney(Math.round(minor / 100) * 100, "INR", { zeroLabel: false });
const dollars = (minor: number) =>
  formatMoney(Math.round(minor / 100) * 100, "USD", { zeroLabel: false });
/** "₹A + $B" under a combined figure; null when it has no dollar part. */
const parts = (m: Metric) =>
  m.split && m.split.usd !== 0
    ? `${rupees(m.split.inr)} + ${dollars(m.split.usd)} at ₹100 = $1`
    : null;

const ROW =
  "group flex min-h-11 items-center gap-3 rounded-[10px] px-3 py-2 -mx-3 transition-colors hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function TreeRow({
  label,
  sub,
  amount,
  href,
  sign,
  strong,
  muted,
}: {
  label: string;
  sub?: string | null;
  amount: string;
  href: string;
  sign?: "−";
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <li>
      <Link href={href} className={ROW}>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-sm",
              strong ? "font-semibold text-foreground" : "text-foreground",
            )}
          >
            {label}
          </span>
          {sub ? (
            <span className="block text-xs text-text-subtle">{sub}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "nums shrink-0 text-right text-sm tabular-nums",
            strong ? "font-semibold" : "",
            muted ? "text-text-subtle" : "text-foreground",
          )}
        >
          {sign ? `${sign} ` : ""}
          {amount}
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-text-subtle opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          aria-hidden
        />
      </Link>
    </li>
  );
}

function Group({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="pt-5 first:pt-0">
      <h3 className="pb-1 text-[13px] text-text-subtle">{title}</h3>
      <ul>{children}</ul>
    </div>
  );
}

/**
 * Where the money is: the three parties that pay Findtern, what went back, what went out, what is coming, and the GST
 * inside it. Every line opens the list behind it. Money in minus refunds is the net figure at the top, so the column adds up.
 */
export function MoneyTree({ o }: { o: FinanceOverview }) {
  const card = (k: string) => o.cards.find((c) => c.key === k);
  const refunds = card("refunds");
  const pro = card("proRevenue");
  const employers = o.bySource.find((s) => s.key === "employers");
  const gstTotal = o.gst.cgstMinor + o.gst.sgstMinor + o.gst.igstMinor;
  const usdSplit = o.employerCurrency.usd.split?.usd ?? 0;
  return (
    <Panel className="lg:sticky lg:top-4">
      <PanelBody>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-foreground">
            Net received
          </h2>
          <Link
            href={o.revenue.href}
            className="nums rounded-sm text-2xl font-semibold tabular-nums tracking-[-0.02em] text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {rupees(o.revenue.value)}
          </Link>
        </div>
        <p className="mt-1 text-xs text-text-subtle">
          {parts(o.revenue) ?? "All time, after refunds"}
        </p>

        <div className="mt-5 border-t border-[color:var(--admin-rule)] pt-4">
          <Group title="Money in">
            {o.bySource.map((s) => (
              <Fragment key={s.key}>
                <TreeRow
                  label={s.label}
                  sub={
                    s.key === "candidates"
                      ? "Activation fees, ₹ only"
                      : s.key === "employers"
                        ? usdSplit
                          ? `Includes ${dollars(usdSplit)} at ₹100 = $1`
                          : "Hiring fees and orders"
                        : "Seat orders"
                  }
                  amount={rupees(s.value)}
                  href={s.href}
                  muted={s.value === 0}
                />
                {s.key === "employers" && pro && employers ? (
                  <TreeRow
                    label="of which Findtern Pro"
                    sub="Without GST, inside the employer figure"
                    amount={rupees(pro.value)}
                    href={pro.href}
                    muted
                  />
                ) : null}
              </Fragment>
            ))}
            {refunds ? (
              <TreeRow
                label="Refunds to employers"
                amount={rupees(refunds.value)}
                href={refunds.href}
                sign="−"
                muted={refunds.value === 0}
              />
            ) : null}
          </Group>
          <Group title="Money out">
            {["paidOutInterns", "paidOutColleges"].map((k) => {
              const c = card(k);
              return c ? (
                <TreeRow
                  key={k}
                  label={c.label}
                  amount={rupees(c.value)}
                  href={c.href}
                  muted={c.value === 0}
                />
              ) : null;
            })}
          </Group>
          <Group title="Coming up">
            {["employerDues", "guaranteeUpcoming"].map((k) => {
              const c = card(k);
              return c ? (
                <TreeRow
                  key={k}
                  label={c.label}
                  sub={
                    c.key === "guaranteeUpcoming"
                      ? `${c.count ?? 0} students, within 30 days`
                      : parts(c)
                  }
                  amount={rupees(c.value)}
                  href={c.href}
                  muted={c.value === 0}
                />
              ) : null;
            })}
          </Group>
          <Group title="GST inside money received">
            <TreeRow
              label="CGST"
              sub="Rajasthan buyers"
              amount={rupees(o.gst.cgstMinor)}
              href={o.gst.href}
              muted={o.gst.cgstMinor === 0}
            />
            <TreeRow
              label="SGST"
              sub="Rajasthan buyers"
              amount={rupees(o.gst.sgstMinor)}
              href={o.gst.href}
              muted={o.gst.sgstMinor === 0}
            />
            <TreeRow
              label="IGST"
              sub="Other states"
              amount={rupees(o.gst.igstMinor)}
              href={o.gst.href}
              muted={o.gst.igstMinor === 0}
            />
            <TreeRow
              label="Total GST"
              amount={rupees(gstTotal)}
              href={o.gst.href}
              strong
            />
          </Group>
        </div>
      </PanelBody>
    </Panel>
  );
}

/** What needs someone today: one row per queue, the count first, the money beside it, the list one click away. */
export function NeedsYou({ alerts }: { alerts: Alert[] }) {
  const open = alerts.filter((a) => a.count > 0);
  const clear = alerts.filter((a) => a.count === 0);
  return (
    <Panel>
      <PanelHeader
        title="Needs you"
        description={
          open.length
            ? `${open.length} of ${alerts.length} queues have something waiting.`
            : "Nothing is waiting on Finance."
        }
      />
      <PanelBody className="pt-2">
        <ul className="divide-y divide-[color:var(--admin-rule)]">
          {open.map((a) => (
            <li key={a.key}>
              <Link href={a.href} className={cn(ROW, "mx-0 py-3")}>
                <span className="nums w-10 shrink-0 text-xl font-semibold tabular-nums text-foreground">
                  {a.count}
                </span>
                <span className="min-w-0 flex-1 text-sm text-foreground">
                  {a.label}
                </span>
                {a.amountMinorInr ? (
                  <span className="nums shrink-0 text-sm tabular-nums text-text-subtle">
                    {rupees(a.amountMinorInr)}
                  </span>
                ) : null}
                <ChevronRight
                  className="size-4 shrink-0 text-text-subtle"
                  aria-hidden
                />
              </Link>
            </li>
          ))}
        </ul>
        {clear.length ? (
          <p className="mt-3 text-xs text-text-subtle">
            Clear:{" "}
            {clear.map((a, i) => (
              <span key={a.key}>
                {i ? ", " : ""}
                <Link
                  href={a.href}
                  className="underline-offset-4 hover:text-foreground hover:underline"
                >
                  {a.label.toLowerCase()}
                </Link>
              </span>
            ))}
            .
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

/** Money in against money out per month, ₹ (dollars at ₹100 = $1): in is the one hue, out is ink. */
export function InOutChart({
  monthly,
}: {
  monthly: FinanceOverview["monthly"];
}) {
  const max = Math.max(1, ...monthly.flatMap((m) => [m.inMinor, m.outMinor]));
  const last = monthly[monthly.length - 1];
  const totalIn = monthly.reduce((s, m) => s + m.inMinor, 0);
  const totalOut = monthly.reduce((s, m) => s + m.outMinor, 0);
  const pct = (v: number) =>
    `${Math.max(v > 0 ? 2 : 0, Math.round((v / max) * 100))}%`;
  return (
    <Panel>
      <PanelHeader
        title="Money in and out"
        description={`Past year: ${rupees(totalIn)} in, ${rupees(totalOut)} out. This month so far: ${rupees(last?.inMinor ?? 0)} in.`}
        action={
          <span className="flex items-center gap-3 text-xs text-text-subtle">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2.5 rounded-[3px] bg-[color:var(--admin-tile)]"
              />
              In
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[3px] bg-ink-400" />
              Out
            </span>
          </span>
        }
      />
      <PanelBody>
        <div className="relative">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between"
          >
            {[max, max / 2, 0].map((v) => (
              <div key={v} className="flex items-center gap-2">
                <span className="nums w-12 shrink-0 text-right text-[11px] tabular-nums text-text-subtle">
                  {formatMoney(v, "INR", { short: true, zeroLabel: false })}
                </span>
                <span className="h-px flex-1 bg-[color:var(--admin-rule)]" />
              </div>
            ))}
          </div>
          <ol
            aria-hidden
            className="relative ml-14 grid h-48 grid-cols-12 items-end gap-1 pb-6 sm:gap-2"
          >
            {monthly.map((m) => (
              <li
                key={m.month}
                className="relative flex h-full items-end justify-center gap-[2px]"
                title={`${istMonthLabel(m.month)}: ${rupees(m.inMinor)} in, ${rupees(m.outMinor)} out`}
              >
                <span
                  className="w-1/2 max-w-3 rounded-t-[3px] bg-[color:var(--admin-tile)]"
                  style={{ height: pct(m.inMinor) }}
                />
                <span
                  className="w-1/2 max-w-3 rounded-t-[3px] bg-ink-400"
                  style={{ height: pct(m.outMinor) }}
                />
                <span className="absolute -bottom-5 text-[11px] text-text-subtle">
                  <span className="sm:hidden">{istMonthLabel(m.month).slice(0, 1)}</span>
                  <span className="hidden sm:inline">{istMonthLabel(m.month).slice(0, 3)}</span>
                </span>
              </li>
            ))}
          </ol>
          <table className="sr-only">
            <caption>Money in and out per month, rupees</caption>
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col">In</th>
                <th scope="col">Out</th>
              </tr>
            </thead>
            <tbody>
              {monthly.map((m) => (
                <tr key={m.month}>
                  <th scope="row">{istMonthLabel(m.month)}</th>
                  <td>{rupees(m.inMinor)}</td>
                  <td>{rupees(m.outMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PanelBody>
    </Panel>
  );
}

/** Which companies pay in rupees and which in dollars, each side its own list, and the two together at ₹100 = $1. */
export function EmployerCurrency({
  c,
}: {
  c: FinanceOverview["employerCurrency"];
}) {
  const combined = c.inr.value + c.usd.value;
  return (
    <Panel>
      <PanelHeader
        title="Employers by currency"
        description={`${rupees(combined)} together, dollars at ₹100 = $1.`}
      />
      <PanelBody className="pt-2">
        <ul>
          <TreeRow
            label="Paid in ₹"
            sub={`${c.inr.count ?? 0} ${c.inr.count === 1 ? "company" : "companies"}`}
            amount={rupees(c.inr.split?.inr ?? c.inr.value)}
            href={c.inr.href}
            muted={c.inr.value === 0}
          />
          <TreeRow
            label="Paid in $"
            sub={`${c.usd.count ?? 0} ${c.usd.count === 1 ? "company" : "companies"} · ${rupees(c.usd.value)} at ₹100 = $1`}
            amount={dollars(c.usd.split?.usd ?? 0)}
            href={c.usd.href}
            muted={c.usd.value === 0}
          />
        </ul>
      </PanelBody>
    </Panel>
  );
}
