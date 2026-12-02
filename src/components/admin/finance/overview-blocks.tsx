import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";

import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { formatMoney } from "@/lib/format";
import type { Alert, FinanceOverview, Metric } from "@/lib/admin/finance/contract";
import { istMonthLabel } from "@/lib/admin/revenue";
import { cn } from "@/lib/utils";

/** ₹ whole rupees for the dashboard (the lists carry the paise). */
export const rupees = (minor: number) => formatMoney(Math.round(minor / 100) * 100, "INR", { zeroLabel: false });
const dollars = (minor: number) => formatMoney(Math.round(minor / 100) * 100, "USD", { zeroLabel: false });
const short = (minor: number) => formatMoney(minor, "INR", { short: true, zeroLabel: false });
/** Share of a whole as a whole percent; "<1%" for a sliver, so a real amount never reads as 0%. */
const share = (part: number, whole: number) => (whole <= 0 || part <= 0 ? "0%" : part / whole < 0.01 ? "<1%" : `${Math.round((part / whole) * 100)}%`);
/** "₹A + $B at ₹100 = $1" under a combined figure; null when it has no dollar part. */
const parts = (m?: Metric) => (m?.split && m.split.usd !== 0 ? `${rupees(m.split.inr)} + ${dollars(m.split.usd)} at ₹100 = $1` : null);

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
/** One subject, one hue: the three payers are the brand green at three strengths, darkest for the first. */
const RAMP = ["bg-[color:var(--admin-tile)]", "bg-brand-400", "bg-brand-200"];
const DEEP_RAMP = [
  "bg-[color:var(--admin-deep-ink)]",
  "bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_58%,transparent)]",
  "bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_30%,transparent)]",
];

/** A 100% bar split into parts with 2px seams; parts at zero are left out, an empty whole is the bare track. */
function ShareBar({ values, tones, track, label, className }: { values: number[]; tones: string[]; track: string; label: string; className?: string }) {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  return (
    <div role="img" aria-label={label} className={cn("flex h-3 w-full gap-[2px] overflow-hidden rounded-full", track, className)}>
      {total > 0
        ? values.map((v, i) =>
            v > 0 ? <span key={i} className={cn("h-full first:rounded-l-full last:rounded-r-full", tones[i])} style={{ width: `${(v / total) * 100}%`, minWidth: 4 }} /> : null,
          )
        : null}
    </div>
  );
}

/**
 * The answer figure, on the one deep card: net received, the three figures it is made from and paid against, and a bar of
 * where the money came from. Every figure but the net opens the list behind it (no one list adds up to the net).
 */
export function FinanceHero({ o }: { o: FinanceOverview }) {
  const card = (k: string) => o.cards.find((c) => c.key === k);
  const refunds = card("refunds");
  const pro = card("proRevenue");
  const outInterns = card("paidOutInterns");
  const outColleges = card("paidOutColleges");
  const gross = o.bySource.reduce((s, x) => s + x.value, 0);
  const paidOut = (outInterns?.value ?? 0) + (outColleges?.value ?? 0);
  const usd = o.employerCurrency.usd.split?.usd ?? 0;

  const figures = [
    { label: "Money in", value: rupees(gross), sub: "Before refunds", href: null },
    { label: "Refunded", value: `${refunds?.value ? "− " : ""}${rupees(refunds?.value ?? 0)}`, sub: "To employers", href: refunds?.href ?? null },
    { label: "Paid out", value: rupees(paidOut), sub: `Interns ${short(outInterns?.value ?? 0)} · colleges ${short(outColleges?.value ?? 0)}`, href: null },
  ] as { label: string; value: string; sub: string; href: string | null }[];
  const ink = "text-[color:var(--admin-deep-ink)]";
  const soft = "text-[color:color-mix(in_srgb,var(--admin-deep-ink)_72%,transparent)]";

  return (
    <section aria-labelledby="fin-net" className={cn("overflow-hidden rounded-[var(--radius-admin-card)] bg-[color:var(--admin-deep)] p-5 sm:p-7", ink)}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:items-end">
        <div className="min-w-0">
          <h2 id="fin-net" className={cn("text-sm", soft)}>
            Net received, all time
          </h2>
          <p className="nums mt-1 text-[2.5rem] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[2.75rem]">{rupees(o.revenue.value)}</p>
          <p className={cn("mt-2 text-sm", soft)}>{parts(o.revenue) ?? "Money in less refunds"}</p>
        </div>
        <ul className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_14%,transparent)] sm:grid-cols-3">
          {figures.map((f) => {
            // Phone: one compact row (label left, figure right); from sm up, a column per figure.
            const body = (
              <>
                <span className={cn("flex items-center justify-between gap-2 text-sm", soft)}>
                  {f.label}
                  {f.href ? <ArrowUpRight className="hidden size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 sm:block" aria-hidden /> : null}
                </span>
                <span className="nums row-span-2 text-lg font-semibold tabular-nums tracking-[-0.01em] sm:row-span-1 sm:text-xl">{f.value}</span>
                <span className={cn("truncate text-xs", soft)}>{f.sub}</span>
              </>
            );
            const box = "grid h-full grid-cols-[1fr_auto] items-center gap-x-3 px-4 py-3 sm:grid-cols-1 sm:content-start sm:gap-y-1 sm:p-4";
            return (
              <li key={f.label} className="bg-[color:var(--admin-deep)]">
                {f.href ? (
                  <Link href={f.href} className={cn("group transition-colors hover:bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_7%,var(--admin-deep))]", box, FOCUS)}>
                    {body}
                  </Link>
                ) : (
                  <div className={box}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="mt-7">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-medium">Where the money came from</h3>
          <span className={cn("nums text-xs tabular-nums", soft)}>{rupees(gross)} in</span>
        </div>
        <ShareBar
          className="mt-3"
          values={o.bySource.map((s) => s.value)}
          tones={DEEP_RAMP}
          track="bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_10%,transparent)]"
          label={o.bySource.map((s) => `${s.label} ${share(s.value, gross)}`).join(", ")}
        />
        <ul className="mt-4 grid grid-cols-3 gap-2">
          {o.bySource.map((s, i) => (
            <li key={s.key}>
              <Link href={s.href} className={cn("group -mx-1 flex items-start gap-2 rounded-xl px-1 py-1.5 sm:-mx-2 sm:gap-2.5 sm:px-2 transition-colors hover:bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_7%,transparent)]", FOCUS)}>
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DEEP_RAMP[i])} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-xs font-medium sm:text-sm">{s.label}</span>
                    <span className={cn("nums text-xs tabular-nums", soft)}>{share(s.value, gross)}</span>
                  </span>
                  <span className="nums block text-sm font-semibold tabular-nums sm:text-base">{rupees(s.value)}</span>
                  <span className={cn("hidden truncate text-xs sm:block", soft)}>
                    {s.key === "candidates"
                      ? "Activation fees, ₹ only"
                      : s.key === "employers"
                        ? [usd ? `incl. ${dollars(usd)}` : "Hiring fees", pro?.value ? `Pro ${short(pro.value)}` : null].filter(Boolean).join(" · ")
                        : "Seat orders"}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What needs someone today: one row per waiting queue, the count first, the money beside it, the list one click away. */
export function NeedsYou({ alerts, className }: { alerts: Alert[]; className?: string }) {
  const open = alerts.filter((a) => a.count > 0);
  const clear = alerts.filter((a) => a.count === 0);
  return (
    <Panel className={cn("h-full", className)}>
      <PanelHeader title="Needs you" description={open.length ? `${open.length} of ${alerts.length} queues waiting` : "Nothing is waiting on Finance"} />
      <PanelBody className="pt-3">
        {open.length ? (
          <ul className="space-y-1.5">
            {open.map((a) => (
              <li key={a.key}>
                <Link href={a.href} className={cn("group flex min-h-12 items-center gap-3 rounded-xl bg-[color:var(--admin-panel-2)] px-3 py-2 transition-colors hover:bg-[color:var(--admin-bar-tint)]", FOCUS)}>
                  <span className="nums grid h-8 min-w-8 shrink-0 place-items-center rounded-lg bg-warning-soft px-1.5 text-sm font-semibold tabular-nums text-warning">{a.count}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-foreground">{a.label}</span>
                    {a.amountMinorInr ? <span className="nums block text-xs tabular-nums text-text-subtle">{rupees(a.amountMinorInr)}</span> : null}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-text-subtle transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {clear.length ? (
          <p className={cn("text-xs leading-relaxed text-text-subtle", open.length && "mt-4")}>
            <span className="text-foreground">All clear:</span>{" "}
            {clear.map((a, i) => (
              <span key={a.key}>
                {i ? ", " : ""}
                <Link href={a.href} className="rounded-sm underline-offset-4 hover:text-foreground hover:underline">
                  {a.label.toLowerCase()}
                </Link>
              </span>
            ))}
          </p>
        ) : null}
      </PanelBody>
    </Panel>
  );
}

/** Round, even steps for an axis: 1, 2, 2.5 or 5 times a power of ten. */
function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/**
 * Which way the money flowed each month: money in as columns above one zero line, money out below it, on one scale
 * (₹, dollars at ₹100 = $1). Hover a month for its in, out and net; the same figures are in a table for screen readers.
 */
export function FlowChart({
  monthly,
  className,
  title = "Money in and out",
  description,
  labels = { in: "In", out: "Out" },
}: {
  monthly: FinanceOverview["monthly"];
  className?: string;
  /** Intern Reports reuses the chart for its own range (any number of months) and its own words. */
  title?: string;
  description?: string;
  labels?: { in: string; out: string };
}) {
  const maxIn = Math.max(0, ...monthly.map((m) => m.inMinor));
  const maxOut = Math.max(0, ...monthly.map((m) => m.outMinor));
  const step = niceStep(Math.max(maxIn, maxOut, 100_000) / 2);
  const up = Math.max(1, Math.ceil(maxIn / step));
  const down = Math.max(maxOut > 0 ? 1 : 0, Math.ceil(maxOut / step));
  const rows = up + down;
  const top = (up / rows) * 100;
  const totalIn = monthly.reduce((s, m) => s + m.inMinor, 0);
  const totalOut = monthly.reduce((s, m) => s + m.outMinor, 0);
  const net = totalIn - totalOut;
  const ticks = Array.from({ length: rows + 1 }, (_, k) => (up - k) * step);
  const lastKey = monthly[monthly.length - 1]?.month;
  // A range longer than a year repeats month names: the tooltip and the table say which year.
  const nameOf = (month: string) => (monthly.length > 12 ? `${istMonthLabel(month)} ${month.slice(0, 4)}` : istMonthLabel(month));

  return (
    <Panel className={className}>
      <PanelHeader
        title={title}
        description={description ?? `Past year · ${net < 0 ? "−" : "+"}${rupees(Math.abs(net))} after money out`}
        action={
          <span className="flex items-center gap-4 text-xs text-text-subtle">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[3px] bg-[color:var(--admin-tile)]" />
              {labels.in} <span className="nums tabular-nums text-foreground">{rupees(totalIn)}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[3px] bg-ink-400" />
              {labels.out} <span className="nums tabular-nums text-foreground">{rupees(totalOut)}</span>
            </span>
          </span>
        }
      />
      <PanelBody className="pt-4">
        <div className="relative h-60 sm:h-64">
          {/* Gridlines on the one even step; the zero line is the one heavier rule. */}
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bottom-6">
            {ticks.map((v, k) => (
              <div key={k} className="absolute inset-x-0 flex items-center gap-2" style={{ top: `${(k / rows) * 100}%`, transform: "translateY(-50%)" }}>
                <span className="nums w-11 shrink-0 text-right text-[11px] tabular-nums text-text-subtle">{v === 0 ? "₹0" : `${v < 0 ? "−" : ""}${short(Math.abs(v))}`}</span>
                <span className={cn("flex-1", v === 0 ? "h-[1.5px] bg-ink-300" : "h-px bg-[color:var(--admin-rule)]")} />
              </div>
            ))}
          </div>
          <ol aria-hidden className="absolute top-0 right-0 bottom-6 left-[3.25rem] grid gap-1 sm:gap-2" style={{ gridTemplateColumns: `repeat(${Math.max(1, monthly.length)}, minmax(0, 1fr))` }}>
            {monthly.map((m, idx) => {
              const label = nameOf(m.month);
              const flat = !m.inMinor && !m.outMinor;
              return (
                <li key={m.month} className="group/col relative h-full">
                  <div className="absolute inset-x-0 top-0 flex items-end justify-center" style={{ height: `${top}%` }}>
                    {m.inMinor > 0 ? <span className="w-full max-w-7 rounded-t-[4px] bg-[color:var(--admin-tile)] transition-opacity group-hover/col:opacity-85" style={{ height: `${(m.inMinor / (up * step)) * 100}%`, minHeight: 2 }} /> : null}
                  </div>
                  <div className="absolute inset-x-0 bottom-0 flex items-start justify-center" style={{ height: `${100 - top}%` }}>
                    {m.outMinor > 0 && down ? <span className="w-full max-w-7 rounded-b-[4px] bg-ink-400 transition-opacity group-hover/col:opacity-85" style={{ height: `${(m.outMinor / (down * step)) * 100}%`, minHeight: 2 }} /> : null}
                  </div>
                  <span className={cn("absolute inset-x-0 -bottom-6 text-center text-[11px]", m.month === lastKey ? "font-medium text-foreground" : "text-text-subtle")}>
                    <span className="sm:hidden">{label.slice(0, 1)}</span>
                    <span className="hidden sm:inline">{label.slice(0, 3)}</span>
                  </span>
                  {flat ? null : (
                    <span className={cn("pointer-events-none absolute top-2 z-10 hidden w-max rounded-lg bg-[color:var(--admin-pop)] px-2.5 py-1.5 text-xs text-[color:var(--admin-pop-ink)] shadow-lg group-hover/col:block", idx < 2 ? "left-0" : idx > monthly.length - 3 ? "right-0" : "left-1/2 -translate-x-1/2")}>
                      <span className="block font-medium">{label}</span>
                      <span className="nums block tabular-nums">{labels.in} {rupees(m.inMinor)}</span>
                      <span className="nums block tabular-nums">{labels.out} {rupees(m.outMinor)}</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
        <table className="sr-only">
          <caption>Money in and out per month, rupees, dollars at ₹100 = $1</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">{labels.in}</th>
              <th scope="col">{labels.out}</th>
            </tr>
          </thead>
          <tbody>
            {monthly.map((m) => (
              <tr key={m.month}>
                <th scope="row">{nameOf(m.month)}</th>
                <td>{rupees(m.inMinor)}</td>
                <td>{rupees(m.outMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </PanelBody>
    </Panel>
  );
}

function LegendRow({ tone, label, sub, amount, href, note }: { tone: string; label: string; sub?: string | null; amount: string; href: string; note?: string }) {
  return (
    <li>
      <Link href={href} className={cn("group -mx-2 flex min-h-11 items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-[color:var(--admin-panel-2)]", FOCUS)}>
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", tone)} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-foreground">{label}</span>
          {sub ? <span className="block truncate text-xs text-text-subtle">{sub}</span> : null}
        </span>
        <span className="text-right">
          <span className="nums block text-sm font-medium tabular-nums text-foreground">{amount}</span>
          {note ? <span className="nums block text-xs tabular-nums text-text-subtle">{note}</span> : null}
        </span>
      </Link>
    </li>
  );
}

/** GST inside money received: the total, a bar of its three heads, and each head with its share. */
export function GstCard({ gst }: { gst: FinanceOverview["gst"] }) {
  const heads = [
    { label: "CGST", sub: "Rajasthan buyers", v: gst.cgstMinor },
    { label: "SGST", sub: "Rajasthan buyers", v: gst.sgstMinor },
    { label: "IGST", sub: "Other states", v: gst.igstMinor },
  ];
  const total = heads.reduce((s, h) => s + h.v, 0);
  return (
    <Panel className="h-full">
      <PanelHeader title="GST collected" description="Inside money received" linkHref={gst.href} linkLabel="Open GST documents" />
      <PanelBody className="pt-3">
        <p className="nums text-2xl font-semibold tabular-nums tracking-[-0.02em] text-foreground">{rupees(total)}</p>
        <ShareBar className="mt-3" values={heads.map((h) => h.v)} tones={RAMP} track="bg-[color:var(--admin-panel-2)]" label={heads.map((h) => `${h.label} ${share(h.v, total)}`).join(", ")} />
        <ul className="mt-3">
          {heads.map((h, i) => (
            <LegendRow key={h.label} tone={RAMP[i]} label={h.label} sub={h.sub} amount={rupees(h.v)} note={share(h.v, total)} href={gst.href} />
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

/** Employers by the currency they pay in: a thin ring of ₹ against $ (at ₹100 = $1), the total in its centre. */
export function CurrencyCard({ c }: { c: FinanceOverview["employerCurrency"] }) {
  const inrV = Math.max(0, c.inr.value);
  const usdV = Math.max(0, c.usd.value);
  const combined = inrV + usdV;
  const r = 44;
  const len = 2 * Math.PI * r;
  const usdLen = combined > 0 ? (usdV / combined) * len : 0;
  const n = (x?: number) => `${x ?? 0} ${x === 1 ? "company" : "companies"}`;
  return (
    <Panel className="h-full">
      <PanelHeader title="Employers by currency" description="Dollars counted at ₹100 = $1" />
      <PanelBody className="pt-3">
        <div className="flex items-center gap-4">
          <div className="relative size-24 shrink-0">
            <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label={`Paid in rupees ${share(inrV, combined)}, in dollars ${share(usdV, combined)}`}>
              <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-[color:var(--admin-tile)]" />
              {usdLen > 0 ? <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-brand-200" strokeDasharray={`${Math.max(usdLen - 2, 1)} ${len}`} /> : null}
              {combined <= 0 ? <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-[color:var(--admin-panel-2)]" /> : null}
            </svg>
            <span className="absolute inset-0 grid place-items-center text-center">
              <span>
                <span className="nums block text-sm font-semibold tabular-nums text-foreground">{short(combined)}</span>
                <span className="block text-[11px] text-text-subtle">together</span>
              </span>
            </span>
          </div>
          <ul className="min-w-0 flex-1">
            <LegendRow tone="bg-[color:var(--admin-tile)]" label="Paid in ₹" sub={n(c.inr.count)} amount={rupees(c.inr.split?.inr ?? c.inr.value)} note={share(inrV, combined)} href={c.inr.href} />
            <LegendRow tone="bg-brand-200" label="Paid in $" sub={n(c.usd.count)} amount={dollars(c.usd.split?.usd ?? 0)} note={share(usdV, combined)} href={c.usd.href} />
          </ul>
        </div>
      </PanelBody>
    </Panel>
  );
}

/** Money already promised: what employers owe on accepted offers, and the guarantee refunds falling due within 30 days. */
export function ComingUpCard({ o }: { o: FinanceOverview }) {
  const dues = o.cards.find((c) => c.key === "employerDues");
  const guarantee = o.cards.find((c) => c.key === "guaranteeUpcoming");
  const offers = o.alerts.find((a) => a.key === "employerOffers")?.count;
  const rows = [
    dues && { dir: "In", label: "Employers owe", sub: parts(dues) ?? (offers != null ? `${offers} accepted ${offers === 1 ? "offer" : "offers"}, not paid` : "Accepted offers, not paid"), m: dues },
    guarantee && { dir: "Out", label: "Guarantee refunds", sub: `${guarantee.count ?? 0} ${guarantee.count === 1 ? "student" : "students"} in the next 30 days`, m: guarantee },
  ].filter(Boolean) as { dir: string; label: string; sub: string; m: Metric }[];
  return (
    <Panel className="h-full">
      <PanelHeader title="Coming up" description="Promised, not moved yet" />
      <PanelBody className="space-y-2 pt-3">
        {rows.map((r) => (
          <Link key={r.m.key} href={r.m.href} className={cn("group block rounded-xl bg-[color:var(--admin-panel-2)] p-3.5 transition-colors hover:bg-[color:var(--admin-bar-tint)]", FOCUS)}>
            <span className="flex items-center justify-between gap-2 text-sm text-text-subtle">
              <span>
                {r.label} <span className="text-xs">· money {r.dir.toLowerCase()}</span>
              </span>
              <ArrowUpRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
            </span>
            <span className={cn("nums mt-1 block text-xl font-semibold tabular-nums tracking-[-0.01em]", r.m.value ? "text-foreground" : "text-text-subtle")}>{rupees(r.m.value)}</span>
            <span className="block truncate text-xs text-text-subtle">{r.sub}</span>
          </Link>
        ))}
      </PanelBody>
    </Panel>
  );
}
