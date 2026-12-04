"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { BreakdownTrigger } from "@/components/admin/finance/smart-table";
import { cn } from "@/lib/utils";

/**
 * The Intern dashboard's money tree (owner sketch 4): nodes in columns on the deep card, joined by flows whose
 * thickness is the number of students or hires going that way (a Sankey drawn honestly: thickness ∝ count, stacked where
 * several leave or join one node). The selected group's path is lit; the rest stay quiet. Phone: the same nodes as an
 * indented list. Every node opens the list behind it in a floating pop-up (owner spec, 3 Dec 2026: no redirects).
 */

export type TreeNode = {
  id: string;
  label: string;
  /** The figure: a count or a money string. */
  value: string;
  sub?: string;
  /** The admin JSON route of the list behind the figure (a DataSet); every node has one. */
  breakdown?: string;
  /** On the selected path (lit). */
  lit?: boolean;
  /** The selected group node. */
  current?: boolean;
  /** The scope's root ("Paid"): drawn larger. */
  lead?: boolean;
  /** Prefix of the pop-up's remembered column choices (default "intern-dash"). */
  storage?: string;
  /** An empty slot that keeps the next node on its parent's row (the Employers tree's last column). */
  spacer?: boolean;
};
export type TreeEdge = { from: string; to: string; weight: number; lit?: boolean };

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--admin-deep-ink)]";
const soft = "text-[color:color-mix(in_srgb,var(--admin-deep-ink)_72%,transparent)]";
const MAX_STROKE = 22;
const MIN_STROKE = 2;

type Path = { d: string; w: number; lit: boolean; key: string };

function useFlows(ref: React.RefObject<HTMLDivElement | null>, edges: TreeEdge[], maxWeight: number) {
  const [paths, setPaths] = useState<Path[]>([]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const draw = () => {
      const box = root.getBoundingClientRect();
      const rect = (id: string) => root.querySelector<HTMLElement>(`[data-node="${id}"]`)?.getBoundingClientRect() ?? null;
      const width = (w: number) => (w <= 0 ? 0 : Math.max(MIN_STROKE, (w / Math.max(1, maxWeight)) * MAX_STROKE));
      // Stack the flows leaving (and joining) a node by the height of the node they go to (come from), centred on it.
      const outs = new Map<string, TreeEdge[]>();
      const ins = new Map<string, TreeEdge[]>();
      for (const e of edges) {
        outs.set(e.from, [...(outs.get(e.from) ?? []), e]);
        ins.set(e.to, [...(ins.get(e.to) ?? []), e]);
      }
      const offset = (list: TreeEdge[], e: TreeEdge, by: (x: TreeEdge) => number) => {
        const sorted = list.slice().sort((a, b) => by(a) - by(b));
        const total = sorted.reduce((s, x) => s + width(x.weight), 0);
        let y = -total / 2;
        for (const x of sorted) {
          if (x === e) return y + width(x.weight) / 2;
          y += width(x.weight);
        }
        return 0;
      };
      const mid = (id: string) => {
        const r = rect(id);
        return r ? r.top + r.height / 2 : 0;
      };
      const out: Path[] = [];
      for (const e of edges) {
        const a = rect(e.from);
        const b = rect(e.to);
        const w = width(e.weight);
        if (!a || !b || w === 0) continue;
        const x1 = a.right - box.left;
        const x2 = b.left - box.left;
        const y1 = a.top + a.height / 2 - box.top + offset(outs.get(e.from)!, e, (x) => mid(x.to));
        const y2 = b.top + b.height / 2 - box.top + offset(ins.get(e.to)!, e, (x) => mid(x.from));
        const c = (x2 - x1) * 0.5;
        out.push({ key: `${e.from}>${e.to}`, w, lit: !!e.lit, d: `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}` });
      }
      setPaths(out);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(root);
    return () => ro.disconnect();
  }, [ref, edges, maxWeight]);
  return paths;
}

function Node({ n }: { n: TreeNode }) {
  if (n.spacer) return <div aria-hidden className="invisible min-h-[5.5rem]" />;
  const body = (
    <>
      <span className={cn("block text-[13px] leading-snug", n.current ? "text-[color:var(--admin-deep)]" : soft)}>{n.label}</span>
      <span className={cn("nums mt-0.5 block font-semibold tabular-nums tracking-[-0.02em]", n.lead ? "text-[1.75rem] leading-none" : "text-lg leading-tight")}>{n.value}</span>
      {n.sub ? <span className={cn("mt-0.5 block text-xs leading-snug", n.current ? "text-[color:color-mix(in_srgb,var(--admin-deep)_75%,transparent)]" : soft)}>{n.sub}</span> : null}
    </>
  );
  const box = cn(
    "relative z-10 block rounded-xl px-3.5 py-2.5 transition-colors",
    n.current
      ? "bg-[color:var(--admin-deep-ink)] text-[color:var(--admin-deep)]"
      : n.lit
        ? "bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_14%,var(--admin-deep))]"
        : "bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_7%,var(--admin-deep))]",
  );
  return n.breakdown ? (
    <div data-node={n.id} className="relative z-10">
      <BreakdownTrigger
        href={n.breakdown}
        label={`${n.label}: ${n.value}. Open the list`}
        storageKey={n.storage ? `${n.storage}-${n.id}` : `intern-dash-${n.id.split("-")[0]}`}
        className={cn(box, "w-full text-left", FOCUS, !n.current && "hover:bg-[color:color-mix(in_srgb,var(--admin-deep-ink)_20%,var(--admin-deep))]")}
      >
        {body}
      </BreakdownTrigger>
    </div>
  ) : (
    <div data-node={n.id} className={box}>
      {body}
    </div>
  );
}

/**
 * `columns`: the nodes, left to right, each column top to bottom. `edges`: who flows to whom, weighted by count.
 * `outline`: the phone list, each entry with its depth.
 */
export function InternTreeDiagram({ columns, edges, outline, label, grid }: { columns: TreeNode[][]; edges: TreeEdge[]; outline: (TreeNode & { depth: number })[]; label: string; /** Desktop column template (the Employers tree has seven). */ grid?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const maxWeight = Math.max(1, ...edges.map((e) => e.weight));
  const paths = useFlows(ref, edges, maxWeight);
  const lit = "color-mix(in srgb, var(--admin-deep-ink) 62%, transparent)";
  const quiet = "color-mix(in srgb, var(--admin-deep-ink) 16%, transparent)";

  return (
    <>
      <div ref={ref} role="group" aria-label={label} className={cn("relative hidden lg:grid", grid ?? "lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.05fr)_minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-x-9")}>
        <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
          {paths
            .slice()
            .sort((a, b) => Number(a.lit) - Number(b.lit))
            .map((p) => (
              <path key={p.key} d={p.d} fill="none" stroke={p.lit ? lit : quiet} strokeWidth={p.w} strokeLinecap="butt" className="transition-[stroke] duration-300 motion-reduce:transition-none" />
            ))}
        </svg>
        {columns.map((col, i) => (
          <div key={i} className="flex flex-col justify-center gap-3 py-1">
            {col.map((n) => (
              <Node key={n.id} n={n} />
            ))}
          </div>
        ))}
      </div>

      <ul aria-label={label} className="space-y-1.5 lg:hidden">
        {outline.map((n) => (
          <li key={n.id} style={{ paddingLeft: `${n.depth * 14}px` }} className={cn(n.depth > 0 && "border-l border-[color:color-mix(in_srgb,var(--admin-deep-ink)_18%,transparent)]")}>
            <div className={cn(n.depth > 0 && "ml-2")}>
              <Node n={{ ...n, lead: false }} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
