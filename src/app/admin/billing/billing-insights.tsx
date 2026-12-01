"use client";

import { useState, type KeyboardEvent } from "react";

import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { useWidth } from "@/components/admin/charts/use-width";
import { niceTicks } from "@/lib/admin/chart-geometry";
import { consolidateInr, formatChartMinor, formatMoneyTotal, type CurrencyView, type Money } from "@/lib/admin/billing/currency";
import { funnelRates } from "@/lib/admin/billing/insights";
import type { BillingInsights, FlowMonth, PromoSeries } from "@/lib/admin/billing/types";
import { cn } from "@/lib/utils";

type Open = (view: string, title: string) => void;

const n = (x: number) => x.toLocaleString("en-IN");
const ROW_BTN =
  "apple-spring w-full rounded-lg text-left hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const onKey = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/* ── Money in and out by month ──────────────────────────────────────────── */

const PAD = { top: 22, right: 8, bottom: 26, left: 52 };

function FlowChart({ months, inLabel, outLabel, selected, view, onSelect, onOpen }: { months: FlowMonth[]; inLabel: string; outLabel: string; selected: number; view: CurrencyView; onSelect: (i: number) => void; onOpen: (m: FlowMonth) => void }) {
  const inr = (x: number) => formatChartMinor(x, view);
  const short = (x: number) => formatChartMinor(x, view, true);
  const [ref, width] = useWidth<HTMLDivElement>(720);
  const [focused, setFocused] = useState<number | null>(null);
  const height = 260;
  const maxIn = Math.max(0, ...months.map((m) => m.inMinor));
  const maxOut = Math.max(0, ...months.map((m) => m.outMinor));
  // One scale above and below the zero line, so a rupee out is as long as a rupee in.
  // The step comes from the larger side, so the gridlines stay 4-8 in all whatever the mix of in and out.
  const ticks = niceTicks(Math.max(maxIn, maxOut, 1), 4);
  const step = ticks[1] ?? 1;
  const upSteps = Math.max(1, Math.ceil(maxIn / step - 1e-9));
  const downSteps = maxOut > 0 ? Math.ceil(maxOut / step - 1e-9) : 0;
  const up = Array.from({ length: upSteps + 1 }, (_, i) => i * step);
  const down = Array.from({ length: downSteps }, (_, i) => -(i + 1) * step);
  const top = upSteps * step;
  const bottom = downSteps * step;
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const plotH = height - PAD.top - PAD.bottom;
  const yAt = (v: number) => PAD.top + ((top - v) / (top + bottom)) * plotH;
  const zero = yAt(0);
  const slot = plotW / Math.max(1, months.length);
  const barW = Math.max(8, Math.min(30, slot * 0.56));
  const showValues = slot >= 46;
  const best = maxIn > 0 ? months.findIndex((m) => m.inMinor === maxIn) : -1;
  const labelEvery = slot < 34 ? 2 : 1;

  return (
    <div ref={ref} className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={`${inLabel} above the line and ${outLabel.toLowerCase()} below it, by month. Each month opens its records.`} className="block max-w-full overflow-visible">
        {[...up, ...down].map((t) => (
          <g key={t} aria-hidden>
            <line x1={PAD.left} x2={width - PAD.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--admin-rule)" strokeWidth={t === 0 ? 1.5 : 1} />
            <text x={PAD.left - 8} y={yAt(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-text-subtle)" className="nums">
              {`${t < 0 ? "−" : ""}${short(Math.abs(t))}`}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = PAD.left + slot * i + slot / 2;
          const hIn = zero - yAt(m.inMinor);
          const hOut = yAt(-m.outMinor) - zero;
          const on = i === selected;
          const name = `${m.label}: ${inLabel.toLowerCase()} ${inr(m.inMinor)} from ${n(m.inCount)}, ${outLabel.toLowerCase()} ${inr(m.outMinor)} from ${n(m.outCount)}. Open the records.`;
          return (
            <g
              key={m.key}
              role="button"
              tabIndex={0}
              aria-label={name}
              className="cursor-pointer outline-none"
              onPointerEnter={() => onSelect(i)}
              onFocus={() => {
                setFocused(i);
                onSelect(i);
              }}
              onBlur={() => setFocused(null)}
              onClick={() => onOpen(m)}
              onKeyDown={onKey(() => onOpen(m))}
            >
              <rect x={cx - slot / 2} y={0} width={slot} height={height} fill={on ? "var(--admin-panel-2)" : "transparent"} rx={6} />
              {m.inMinor > 0 ? <rect x={cx - barW / 2} y={zero - Math.max(2, hIn)} width={barW} height={Math.max(2, hIn)} rx={3} fill="var(--admin-tile)" /> : null}
              {m.outMinor > 0 ? <rect x={cx - barW / 2} y={zero + 1} width={barW} height={Math.max(2, hOut)} rx={3} fill="var(--admin-hatch)" /> : null}
              {m.inMinor > 0 && (showValues || i === best || on) ? (
                <text aria-hidden x={cx} y={zero - Math.max(2, hIn) - 6} textAnchor="middle" fontSize="11" fontWeight={i === best || on ? 600 : 400} fill={i === best || on ? "var(--color-foreground)" : "var(--color-text-subtle)"} className="nums">
                  {short(m.inMinor)}
                </text>
              ) : null}
              {i % labelEvery === (months.length - 1) % labelEvery ? (
                <text aria-hidden x={cx} y={height - 6} textAnchor="middle" fontSize="12" fontWeight={on ? 600 : 400} fill={on ? "var(--color-foreground)" : "var(--color-text-subtle)"}>
                  {m.label}
                </text>
              ) : null}
              {/* Focus ring drawn in the chart so it follows the column, not the whole SVG. */}
              {focused === i ? <rect x={cx - slot / 2 + 1} y={1} width={slot - 2} height={height - 2} rx={6} fill="none" stroke="var(--color-ring)" strokeWidth={2} /> : null}
            </g>
          );
        })}
      </svg>
      <table className="sr-only">
        <caption>{inLabel} and {outLabel.toLowerCase()} by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">{inLabel}</th>
            <th scope="col">{outLabel}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.key}>
              <th scope="row">{m.label} {m.key.slice(0, 4)}</th>
              <td>{inr(m.inMinor)}</td>
              <td>{inr(m.outMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Swatch({ tone }: { tone: "in" | "out" }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-[3px]", tone === "in" ? "bg-[color:var(--admin-tile)]" : "bg-[color:var(--admin-hatch)]")} />;
}

function signed(minor: number, view: CurrencyView) {
  const abs = formatChartMinor(Math.abs(minor), view);
  return minor === 0 ? abs : `${minor > 0 ? "+" : "−"}${abs}`;
}

export function FlowPanel({ flow, view, onOpen }: { flow: BillingInsights["flow"]; view: CurrencyView; onOpen: Open }) {
  const inr = (x: number) => formatChartMinor(x, view);
  const last = flow.months.length - 1;
  const moved = (x: FlowMonth) => x.inMinor > 0 || x.outMinor > 0;
  // Open on the latest month with any money, so the 1st of a month does not lead with an empty "so far".
  const latest = flow.months.findLastIndex(moved);
  const lead = latest >= 0 ? latest : last;
  const [selected, setSelected] = useState(lead);
  const m = flow.months[selected];
  const now = flow.months[lead];
  const prev = flow.months[lead - 1];
  const total = flow.months.reduce((s, x) => s + x.inMinor, 0);
  const empty = latest < 0;
  const end = flow.months[last];
  const year = `${flow.months[0]?.label} ${flow.months[0]?.key.slice(0, 4)} – ${end?.label} ${end?.key.slice(0, 4)}`;
  const finding = now && prev ? `${inr(now.inMinor)} in ${now.label}${lead === last ? " so far" : ""}, ${signed(now.inMinor - prev.inMinor, view)} against ${prev.label}` : now ? `${inr(now.inMinor)} in ${now.label}` : "";

  return (
    <Panel className="lg:col-span-2">
      <PanelHeader
        title="Money in and out, by month"
        description={empty ? year : `${finding}. ${inr(total)} in over the past year${flow.approx || view === "usd" ? " (converted at ₹100 = $1, approx.)" : ""}.`}
        action={
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-subtle">
            <li className="flex items-center gap-1.5"><Swatch tone="in" />{flow.inLabel}</li>
            <li className="flex items-center gap-1.5"><Swatch tone="out" />{flow.outLabel}</li>
          </ul>
        }
      />
      <PanelBody className="pt-2">
        {empty ? (
          <p className="py-16 text-center text-sm text-text-subtle">No money in or out in the past year.</p>
        ) : (
          <>
            {m ? (
              <dl aria-live="polite" className="mb-3 grid grid-cols-3 gap-3 border-b border-[color:var(--admin-rule)] pb-3 text-sm">
                <div className="min-w-0">
                  <dt className="text-text-subtle">{m.label} {m.key.slice(0, 4)}{selected === last ? " (so far)" : ""}</dt>
                  <dd className="nums mt-0.5 font-semibold text-foreground">{signed(m.inMinor - m.outMinor, view)} <span className="font-normal text-text-subtle">net</span></dd>
                </div>
                <div className="min-w-0 text-right sm:text-left">
                  <dt className="flex items-center gap-1.5 text-text-subtle max-sm:justify-end"><Swatch tone="in" />In</dt>
                  <dd className="nums mt-0.5 text-foreground">{inr(m.inMinor)} <span className="text-text-subtle">· {n(m.inCount)}</span></dd>
                </div>
                <div className="min-w-0 text-right sm:text-left">
                  <dt className="flex items-center gap-1.5 text-text-subtle max-sm:justify-end"><Swatch tone="out" />Out</dt>
                  <dd className="nums mt-0.5 text-foreground">{inr(m.outMinor)} <span className="text-text-subtle">· {n(m.outCount)}</span></dd>
                </div>
              </dl>
            ) : null}
            <FlowChart months={flow.months} inLabel={flow.inLabel} outLabel={flow.outLabel} selected={selected} view={view} onSelect={setSelected} onOpen={(x) => onOpen(x.view, `Money in and out, ${x.label} ${x.key.slice(0, 4)}`)} />
            <p className="mt-2 text-xs text-text-subtle">Click a month to see its payments.{flow.note ? ` ${flow.note}` : ""}</p>
          </>
        )}
      </PanelBody>
    </Panel>
  );
}

/* ── Funnel ──────────────────────────────────────────────────────────────── */

export function FunnelPanel({ funnel, onOpen }: { funnel: NonNullable<BillingInsights["funnel"]>; onOpen: Open }) {
  const rates = funnelRates(funnel.steps.map((s) => s.n));
  const first = funnel.steps[0]?.n ?? 0;
  const lastRate = rates[rates.length - 1]?.ofFirst ?? 0;
  return (
    <Panel>
      <PanelHeader title={funnel.title} description={first ? `${lastRate}% of ${n(first)} got all the way. ${funnel.caption}` : funnel.caption} />
      <PanelBody className="pt-2">
        <ol className="space-y-1">
          {funnel.steps.map((s, i) => (
            <li key={s.label}>
              {i > 0 ? (
                <p className="nums py-1 pl-2 text-xs text-text-subtle" aria-hidden>
                  ↓ {rates[i].ofPrev}% of the step before{funnel.steps[i - 1].n - s.n > 0 ? `, ${n(funnel.steps[i - 1].n - s.n)} dropped` : ""}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => onOpen(s.view, s.label)}
                aria-haspopup="dialog"
                aria-label={`${s.label}: ${n(s.n)}, ${rates[i].ofFirst}% of the first step. Open the list`}
                className={cn(ROW_BTN, "block px-2 py-2.5 touch:min-h-11")}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-foreground">{s.label}</span>
                  <span className="nums text-sm">
                    <span className="font-semibold text-foreground">{n(s.n)}</span>
                    <span className="ml-2 text-text-subtle">{rates[i].ofFirst}%</span>
                  </span>
                </span>
                <span aria-hidden className="mt-2 block h-6 w-full overflow-hidden rounded-md bg-[color:var(--admin-panel-2)]">
                  <span
                    className={cn("block h-full rounded-md", i === funnel.steps.length - 1 ? "bg-[color:var(--admin-tile)]" : "bg-[color:var(--admin-bar-tint)]")}
                    style={{ width: `${s.n > 0 ? Math.max(1.5, rates[i].ofFirst) : 0}%` }}
                  />
                </span>
              </button>
            </li>
          ))}
        </ol>
      </PanelBody>
    </Panel>
  );
}

/* ── Balance (All tab) ───────────────────────────────────────────────────── */

export function BalancePanel({ balance, inrView, onOpen }: { balance: NonNullable<BillingInsights["balance"]>; inrView: CurrencyView; onOpen: Open }) {
  const c = (m: Money) => consolidateInr(m);
  const rows = [
    { label: "Received", money: balance.received, view: "received", tone: "in" as const },
    { label: "Paid out", money: balance.paidOut, view: "paid_out", tone: "out" as const },
    { label: "Refunded", money: balance.refunded, view: "refunded", tone: "out" as const },
  ];
  const max = Math.max(1, ...rows.map((r) => c(r.money).minor));
  const net = c(balance.received).minor - c(balance.paidOut).minor - c(balance.refunded).minor;
  const approx = rows.some((r) => c(r.money).approx);
  return (
    <Panel>
      <PanelHeader title="What Findtern kept" description="Everything received, less stipends, bonuses, college payouts and refunds." />
      <PanelBody className="pt-2">
        <p className="nums text-3xl font-semibold tracking-[-0.02em] text-foreground">
          {signed(net, inrView === "usd" ? "usd" : "inr")}
          {approx ? <span className="ml-2 text-sm font-normal text-text-subtle">approx.</span> : null}
        </p>
        <p className="mt-1 text-sm text-text-subtle">{c(balance.received).minor > 0 ? `${Math.round((net / c(balance.received).minor) * 100)}% of what came in stayed` : "Nothing received yet"}</p>
        <ul className="mt-5 space-y-1">
          {rows.map((r) => (
            <li key={r.label}>
              <button type="button" onClick={() => onOpen(r.view, r.label)} aria-haspopup="dialog" className={cn(ROW_BTN, "block px-2 py-2.5 touch:min-h-11")}>
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="flex items-center gap-2 font-medium text-foreground"><Swatch tone={r.tone} />{r.label}</span>
                  <span className="nums text-foreground">{formatMoneyTotal(r.money, inrView)}</span>
                </span>
                <span aria-hidden className="mt-2 block h-2 w-full overflow-hidden rounded-full bg-[color:var(--admin-panel-2)]">
                  <span className={cn("block h-full rounded-full", r.tone === "in" ? "bg-[color:var(--admin-tile)]" : "bg-[color:var(--admin-hatch)]")} style={{ width: `${(c(r.money).minor / max) * 100}%` }} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PanelBody>
    </Panel>
  );
}

/* ── Ranking ─────────────────────────────────────────────────────────────── */

export function RankingPanel({ ranking, inrView, onOpen }: { ranking: BillingInsights["ranking"]; inrView: CurrencyView; onOpen: Open }) {
  const max = Math.max(1, ...ranking.rows.map((r) => r.minor));
  const sum = ranking.rows.reduce((s, r) => s + r.minor, 0);
  const lead = ranking.rows[0];
  return (
    <Panel className="flex flex-col">
      <PanelHeader
        title={ranking.title}
        description={lead && sum > 0 ? `${lead.label} brings ${Math.round((lead.minor / sum) * 100)}% of the top ${ranking.rows.length}. ${ranking.caption}.` : `${ranking.caption}.`}
      />
      <PanelBody className="flex flex-1 flex-col pt-2">
        {ranking.rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-text-subtle">No money received yet.</p>
        ) : (
          <ol className="space-y-0.5">
            {ranking.rows.map((r, i) => (
              <li key={r.key}>
                <button
                  type="button"
                  onClick={() => onOpen(r.view, r.label)}
                  aria-haspopup="dialog"
                  aria-label={`${i + 1}. ${r.label}: ${formatMoneyTotal(r.money, inrView)} from ${n(r.count)} payments. Open them`}
                  className={cn(ROW_BTN, "grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-x-2 px-2 py-2.5 touch:min-h-11")}
                >
                  <span className="nums text-xs text-text-subtle">{i + 1}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{r.label}</span>
                  </span>
                  <span className="nums text-right text-sm">
                    <span className="text-foreground">{formatMoneyTotal(r.money, inrView)}</span>
                    <span className="ml-2 text-xs text-text-subtle">{n(r.count)}×</span>
                  </span>
                  <span aria-hidden className="col-start-2 col-end-4 mt-1.5 block h-1.5 w-full overflow-hidden rounded-full">
                    <span className={cn("block h-full rounded-full", i === 0 ? "bg-[color:var(--admin-tile)]" : "bg-[color:var(--admin-bar-tint)]")} style={{ width: `${Math.max(1, (r.minor / max) * 100)}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-auto flex items-center justify-between gap-3 pt-3 text-sm text-text-subtle">
          <span>{ranking.groups > ranking.rows.length ? `Top ${ranking.rows.length} of ${n(ranking.groups)}` : `${n(ranking.groups)} in all`}</span>
          <button type="button" onClick={() => onOpen(ranking.allView, ranking.title)} aria-haspopup="dialog" className="apple-spring rounded-full px-3 py-1.5 font-medium text-foreground hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11">
            View all
          </button>
        </div>
      </PanelBody>
    </Panel>
  );
}

/* ── Promo codes by discount band ────────────────────────────────────────── */

const PROMO_TONE = ["bg-[color:var(--admin-tile)]", "bg-[color:var(--color-accent-500)]"];

export function PromoPanel({ promos, onOpen }: { promos: PromoSeries[]; onOpen: Open }) {
  const max = Math.max(1, ...promos.flatMap((s) => s.bands.map((b) => b.n)));
  const total = promos.reduce((s, x) => s + x.total, 0);
  const two = promos.length > 1;
  const busiest = promos.map((s) => s.bands.reduce((best, b) => (b.n > best.n ? b : best), s.bands[0]));
  const finding = promos
    .filter((s) => s.total > 0)
    .map((s, i) => `${n(s.total)} ${s.label.toLowerCase()} used a code, most at ${busiest[i]?.label} off`)
    .join("; ");
  return (
    <Panel>
      <PanelHeader
        title="Promo codes by discount"
        description={total ? `${finding}.` : "No promo code has been used yet."}
        action={
          two ? (
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-subtle">
              {promos.map((s, i) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span aria-hidden className={cn("inline-block size-2.5 rounded-[3px]", PROMO_TONE[i])} />
                  {s.label}
                </li>
              ))}
            </ul>
          ) : null
        }
      />
      <PanelBody className="grid gap-6 pt-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="grid h-56 grid-cols-10 items-end gap-1 border-b border-[color:var(--admin-rule)] sm:gap-2" role="group" aria-label="Promo code uses by discount band. Each bar opens its list.">
            {promos[0]?.bands.map((band, b) => (
              <div key={band.label} className="flex h-full min-w-0 items-end justify-center gap-0.5">
                {promos.map((s, i) => {
                  const x = s.bands[b];
                  const h = (x.n / max) * 100;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => onOpen(x.view, `${s.label}, ${x.label} off`)}
                      aria-haspopup="dialog"
                      aria-label={`${s.label}, ${x.label} off: ${n(x.n)} ${x.n === 1 ? s.unit : `${s.unit}s`}. Open the list`}
                      disabled={x.n === 0}
                      className="group flex h-full w-full max-w-9 min-w-0 flex-col items-center justify-end rounded-t-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default"
                    >
                      <span className={cn("nums mb-1 text-[11px]", x.n ? "font-semibold text-foreground" : "text-text-subtle max-sm:invisible")}>{n(x.n)}</span>
                      <span
                        aria-hidden
                        className={cn("block w-full rounded-t-[3px] transition-opacity group-hover:opacity-80", PROMO_TONE[i])}
                        style={{ height: x.n ? `max(3px, calc(${h}% - 1.5rem))` : 0 }}
                      />
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div aria-hidden className="mt-2 grid grid-cols-10 gap-1 text-center text-[11px] leading-tight text-text-subtle sm:gap-2">
            {promos[0]?.bands.map((band, b) => (
              <span key={band.label} className={b % 2 ? "max-sm:invisible" : undefined}>
                {band.label.replace("%", "")}
                <span className="max-sm:hidden">%</span>
              </span>
            ))}
          </div>
          <p className="mt-2 text-xs text-text-subtle">Discount = what the code took off, as a share of the price before it. Click a bar for the list.</p>
        </div>
        <div className="space-y-5">
          {promos.map((s, i) => (
            <section key={s.key} aria-label={s.label}>
              <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
                {two ? <span aria-hidden className={cn("inline-block size-2.5 rounded-[3px]", PROMO_TONE[i])} /> : null}
                {s.label}
              </h3>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                <div>
                  <dt className="text-xs text-text-subtle">Used a code</dt>
                  <dd className="nums font-semibold text-foreground">{n(s.total)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-subtle">Average off</dt>
                  <dd className="nums font-semibold text-foreground">{s.total ? `${s.avgPct}%` : "–"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-text-subtle">Codes</dt>
                  <dd className="nums font-semibold text-foreground">{n(s.distinctCodes)}</dd>
                </div>
              </dl>
              {s.codes.length ? (
                <ol className="mt-2 divide-y divide-[color:var(--admin-rule)]">
                  {s.codes.map((c) => (
                    <li key={c.code}>
                      <button type="button" onClick={() => onOpen(c.view, `Promo code ${c.code}`)} aria-haspopup="dialog" className={cn(ROW_BTN, "flex items-baseline justify-between gap-3 px-2 py-2 text-sm touch:min-h-11")}>
                        <span className="truncate font-mono text-foreground">{c.code}</span>
                        <span className="nums shrink-0 text-text-subtle">{n(c.n)} {c.n === 1 ? s.unit : `${s.unit}s`}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : null}
            </section>
          ))}
        </div>
      </PanelBody>
    </Panel>
  );
}
