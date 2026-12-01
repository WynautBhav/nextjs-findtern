"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { statValueClass } from "@/components/admin/stat-card-class";
import { ADMIN_PILL_PRIMARY } from "@/components/admin/surface";
import { buttonClass } from "@/components/ui/button";
import { formatMoneyTotal, type CurrencyView } from "@/lib/admin/billing/currency";
import type { BillingSummary, InvoiceLink, Kpi, ManualStipend, Slice } from "@/lib/admin/billing/types";
import { cn } from "@/lib/utils";

import { BalancePanel, FlowPanel, FunnelPanel, PromoPanel, RankingPanel } from "./billing-insights";
import { InvoiceDialog } from "./invoice-dialog";
import { RecordsDialog } from "./records-dialog";
import { StipendDialog } from "./stipend-dialog";

const KPI_COLS: Record<number, string> = { 4: "xl:grid-cols-4", 5: "xl:grid-cols-5", 6: "xl:grid-cols-3" };
/** One fill per slice, brand tones first; the last (unpaid / void / pending) is the quiet neutral. Theme-aware tokens. */
const FILL = ["bg-brand-700", "bg-brand-500", "bg-accent-500", "bg-info", "bg-ink-300"];
const fillOf = (i: number, n: number) => (i === n - 1 && n > 3 ? "bg-ink-300" : FILL[i % (FILL.length - 1)]);

function kpiText(k: Kpi, inr: CurrencyView) {
  return k.value.kind === "count" ? k.value.n.toLocaleString("en-IN") : formatMoneyTotal(k.value.money, inr);
}

const APPROX = " (approx.)";

/** The figure: a count, or money with the main amount large and "(approx.)" or the second currency small underneath. */
function Figure({ text, money }: { text: string; money: boolean }) {
  if (!money) return <span className={statValueClass(false, false)}>{text}</span>;
  const approx = text.endsWith(APPROX);
  const [main, ...rest] = (approx ? text.slice(0, -APPROX.length) : text).split(" + ");
  return (
    <div className="[container-type:inline-size]">
      <span className={statValueClass(true, false)}>{main}</span>
      {rest.length || approx ? (
        <span className="nums mt-1.5 block text-base font-medium text-text-subtle">{[...rest.map((r) => `+ ${r}`), approx ? "approx." : ""].filter(Boolean).join(" ")}</span>
      ) : null}
    </div>
  );
}

/** A KPI is a button: the same card as StatCard, but it opens the records behind the figure in place. */
function KpiCard({ kpi, inr, onOpen }: { kpi: Kpi; inr: CurrencyView; onOpen: () => void }) {
  const text = kpiText(kpi, inr);
  const money = kpi.value.kind === "money";
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${kpi.label}: ${text}. Open the records`}
      className="apple-spring group relative flex min-w-0 flex-col items-stretch justify-start rounded-[var(--radius-admin-card)] border border-[color:var(--admin-panel-edge)] bg-[color:var(--admin-panel)] p-[var(--admin-pad-panel)] text-left shadow-[var(--admin-shadow)] hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <p className="pt-1.5 text-sm font-medium text-text-subtle">{kpi.label}</p>
      <div className="mt-3">
        <Figure text={text} money={money} />
      </div>
      <p className="mt-2 text-sm text-text-subtle">{kpi.hint}</p>
    </button>
  );
}

function Breakdown({ summary, inr, onOpen }: { summary: BillingSummary; inr: CurrencyView; onOpen: (s: Slice) => void }) {
  const { chart } = summary;
  const sum = chart.slices.reduce((n, s) => n + s.weight, 0);
  const share = (s: Slice) => (sum ? (s.weight / sum) * 100 : 0);
  const n = chart.slices.length;
  return (
    <Panel>
      <PanelHeader title={chart.title} description={`${chart.total.toLocaleString("en-IN")} ${chart.unit} · ${chart.caption}`} />
      <PanelBody>
        {sum === 0 ? (
          <p className="py-6 text-sm text-text-subtle">Nothing to show yet.</p>
        ) : (
          <>
            <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full" role="presentation">
              {chart.slices.map((s, i) => (s.weight > 0 ? <span key={s.key} className={cn("h-full", fillOf(i, n))} style={{ width: `${share(s)}%` }} /> : null))}
            </div>
            <ul className="mt-4 divide-y divide-[color:var(--admin-rule)]">
              {chart.slices.map((s, i) => (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => onOpen(s)}
                    aria-haspopup="dialog"
                    aria-label={`${s.label}: ${s.count.toLocaleString("en-IN")} ${chart.unit}${s.money ? `, ${formatMoneyTotal(s.money, inr)}` : ""}. Open the records`}
                    className="apple-spring grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-3 text-left hover:bg-[color:var(--admin-panel-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11"
                  >
                    <span aria-hidden className={cn("size-2.5 rounded-full", fillOf(i, n))} />
                    <span className="min-w-0 text-sm font-medium text-foreground">{s.label}</span>
                    <span className="nums text-right text-sm text-foreground">
                      <span className="font-semibold">{s.count.toLocaleString("en-IN")}</span>
                      <span className="ml-2 text-text-subtle">{share(s).toFixed(share(s) % 1 === 0 || share(s) >= 10 ? 0 : 1)}%</span>
                    </span>
                    {s.money ? <span className="nums col-start-2 col-end-4 text-xs text-text-subtle">{formatMoneyTotal(s.money, inr)} received</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <details className="mt-4 text-sm text-text-subtle">
          <summary className="cursor-pointer font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">How these are counted</summary>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            {summary.notes.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </details>
      </PanelBody>
    </Panel>
  );
}

export function BillingView({ summary, mayLog }: { summary: BillingSummary; mayLog: boolean }) {
  const router = useRouter();
  const [inr, setInr] = useState<CurrencyView>("split");
  const [list, setList] = useState<{ view: string; title: string } | null>(null);
  const [invoice, setInvoice] = useState<{ link: Extract<InvoiceLink, { kind: string }>; label: string } | null>(null);
  const [stipend, setStipend] = useState<{ edit: ManualStipend | null } | null>(null);
  /** Bumped after a stipend is saved, so an open list reloads and the cards refresh. */
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const open = (view: string, title: string) => setList({ view, title });
  const usd = summary.insights.usd;

  const toggle = (on: CurrencyView, label: string, short = label) => (
    <button
      type="button"
      aria-pressed={inr === on}
      onClick={() => setInr(on)}
      className={cn(
        "apple-spring h-9 whitespace-nowrap rounded-full px-4 text-sm font-medium max-sm:px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring touch:min-h-11",
        inr === on ? "bg-[color:var(--admin-tile)] text-[color:var(--admin-tile-ink)]" : "text-foreground hover:bg-[color:var(--admin-panel-2)]",
      )}
    >
      <span className="sm:hidden">{short}</span>
      <span className="max-sm:hidden">{label}</span>
    </button>
  );

  return (
    <div className="space-y-6 lg:space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Currency" className="inline-flex gap-1 rounded-full border border-ink-300 p-1">
          {toggle("split", "By currency")}
          {toggle("inr", "All payments (INR)", "All in INR")}
          {toggle("usd", "All payments (USD)", "All in USD")}
        </div>
        {mayLog ? (
          <button type="button" onClick={() => setStipend({ edit: null })} className={buttonClass({ variant: "primary", className: ADMIN_PILL_PRIMARY })}>
            <Plus className="size-4" aria-hidden /> Log a stipend payment
          </button>
        ) : null}
      </div>
      {inr === "inr" ? <p className="-mt-3 text-sm text-text-subtle">USD is converted at a fixed ₹100 = $1, so any figure with dollars in it is approximate.</p> : null}
      {inr === "usd" ? (
        <p className="-mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-subtle">
          <span>INR is converted at a fixed ₹100 = $1, so any figure with rupees in it is approximate.</span>
          <span className="text-foreground">
            {usd.count ? `Received in dollars: ${formatMoneyTotal(usd.money, "split")} from ${usd.count.toLocaleString("en-IN")} ${usd.count === 1 ? "payment" : "payments"}.` : "No payment has come in as dollars yet."}
          </span>
          {usd.count ? (
            <button type="button" onClick={() => open(usd.view, "Payments received in USD")} aria-haspopup="dialog" className="font-medium text-foreground underline underline-offset-2 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              View the USD payments
            </button>
          ) : null}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="-mt-3 text-sm font-medium text-brand-700">
          {saved}
        </p>
      ) : null}

      <div className={cn("grid gap-[var(--admin-gap)] grid-cols-1 sm:grid-cols-2", KPI_COLS[summary.kpis.length] ?? "xl:grid-cols-4")}>
        {summary.kpis.map((k) => (
          <KpiCard key={k.label} kpi={k} inr={inr} onOpen={() => setList({ view: k.view, title: k.label })} />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-[var(--admin-gap)] lg:grid-cols-3">
        <FlowPanel flow={summary.insights.flow} view={inr} onOpen={open} />
        {summary.insights.funnel ? <FunnelPanel funnel={summary.insights.funnel} onOpen={open} /> : null}
        {summary.insights.balance ? <BalancePanel balance={summary.insights.balance} inrView={inr} onOpen={open} /> : null}
      </div>

      <div className="grid grid-cols-1 gap-[var(--admin-gap)] lg:grid-cols-2">
        <Breakdown summary={summary} inr={inr} onOpen={(s) => setList({ view: s.view, title: s.label })} />
        <RankingPanel ranking={summary.insights.ranking} inrView={inr} onOpen={open} />
      </div>

      {summary.insights.promos.length ? <PromoPanel promos={summary.insights.promos} onOpen={open} /> : null}

      {list ? (
        <RecordsDialog
          key={`${list.view}:${version}`}
          tab={summary.tab}
          view={list.view}
          fallbackTitle={list.title}
          inr={inr}
          mayEdit={mayLog}
          onClose={() => setList(null)}
          onInvoice={(link, label) => setInvoice({ link, label })}
          onEdit={(entry) => setStipend({ edit: entry })}
          onLog={mayLog && list.view === "stipends" ? () => setStipend({ edit: null }) : undefined}
        />
      ) : null}
      {invoice ? <InvoiceDialog link={invoice.link} label={invoice.label} onClose={() => setInvoice(null)} /> : null}
      {stipend ? (
        <StipendDialog
          edit={stipend.edit}
          onClose={() => setStipend(null)}
          onSaved={(message) => {
            setStipend(null);
            setSaved(message);
            setVersion((v) => v + 1);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
