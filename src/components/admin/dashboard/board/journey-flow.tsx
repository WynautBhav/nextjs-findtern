"use client";

import { useWidth } from "@/components/admin/charts/use-width";
import type { Journey, JourneyLane, JourneyPart, JourneyStage } from "@/lib/admin/dashboard-board-pure";
import { cn } from "@/lib/utils";

import { CountUp, FacePile, type Face } from "./visuals";

/**
 * The student pipeline as one flow (Vaibhav's list, 1 Dec 2026). Six stages everyone walks, drawn as bars whose height
 * is the people who reached them: the mint part goes on to the next stage, the amber foot is who stopped there, and a
 * ribbon carries the rest forward. Then two lanes, internship and full-time, each scaled to its own receivers:
 * received splits into accepted, awaiting reply and declined, and accepted runs on to hired. Counts, labels and every
 * click target are HTML buttons over the drawing (keyboard and screen reader); the SVG is decoration of the same numbers.
 * On a phone the same numbers are a list.
 */

type OpenIds = (title: string, ids: string[], waiting?: string[]) => void;

const fmt = (n: number) => n.toLocaleString("en-IN");
const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

const C = {
  go: "#cfeee0",
  stop: "var(--color-accent-400)",
  ribbon: "rgba(207, 238, 224, 0.16)",
  hired: "#7be0b0",
  closed: "#5d7f72",
  paid: "#f2faf6",
  college: "#7be0b0",
  promo: "#4f9f7f",
  none: "#3f6f5f",
};
const PART_FILL: Record<string, string> = { paid: C.paid, college: C.college, promo: C.promo, none: C.none };

const BTN = "rounded-md text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[color:var(--admin-deep)]";

/** A ribbon between two vertical spans, as one filled band with eased edges. */
function band(x0: number, a0: number, a1: number, x1: number, b0: number, b1: number) {
  const m = (x0 + x1) / 2;
  return `M${x0},${a0} C${m},${a0} ${m},${b0} ${x1},${b0} L${x1},${b1} C${m},${b1} ${m},${a1} ${x0},${a1} Z`;
}

/* ── The six stages ─────────────────────────────────────────────────────── */

const BAR = 22;
const PLOT = 170;

function Stages({ stages, open, faces }: { stages: JourneyStage[]; open: OpenIds; faces: (ids: string[]) => Face[] }) {
  const [ref, width] = useWidth<HTMLDivElement>(960);
  const n = stages.length;
  const slot = width / n;
  const top = stages[0]?.reached.length || 1;
  const k = PLOT / top;
  const h = (c: number) => (c > 0 ? Math.max(3, c * k) : 0);
  const mid = PLOT / 2 + 6;
  const x = (i: number) => slot * i + 2;
  const finding = stages.slice(0, -1).reduce((best, s, i) => (s.waiting.length > (stages[best]?.waiting.length ?? -1) ? i : best), 0);

  return (
    <div ref={ref} className="relative">
      {/* Header row: each stage's name and how many reached it. */}
      <ol className="grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => (
          <li key={s.key} className="min-w-0 pr-3">
            <button type="button" onClick={() => open(s.label, s.reached, i < n - 1 ? s.waiting : undefined)} aria-label={`${s.label}: ${fmt(s.reached.length)} reached${i > 0 ? `, ${pctOf(s.reached.length, stages[i - 1].reached.length)}% of the stage before` : ""}. Open the list`} className={cn(BTN, "group block w-full")}>
              <span className="block min-h-[2.5rem] text-[0.8125rem] leading-snug text-[#a9cbbd] group-hover:text-white">{s.label}</span>
              <CountUp value={s.reached.length} className="mt-1 block text-[1.75rem] font-semibold leading-none tracking-[-0.02em] text-[#f2faf6] tabular-nums" />
            </button>
          </li>
        ))}
      </ol>

      <svg aria-hidden width={width} height={PLOT + 12} viewBox={`0 0 ${width} ${PLOT + 12}`} className="mt-4 block overflow-visible">
        {stages.map((s, i) => {
          const hr = h(s.reached.length);
          const y = mid - hr / 2;
          const next = stages[i + 1];
          const hn = next ? h(next.reached.length) : 0;
          const goH = next ? Math.min(hr, hn) : hr;
          const parts = s.parts;
          let py = y;
          return (
            <g key={s.key}>
              {next && hn > 0 ? <path d={band(x(i) + BAR, y, y + goH, x(i + 1), mid - hn / 2, mid + hn / 2)} fill={C.ribbon} /> : null}
              {next && s.reached.length > 0 ? (
                <text x={(x(i) + BAR + x(i + 1)) / 2} y={mid - hn / 2 - 8} textAnchor="middle" fontSize="12" fill="#a9cbbd" className="tabular-nums">
                  {pctOf(next.reached.length, s.reached.length)}%
                </text>
              ) : null}
              <rect x={x(i)} y={y} width={BAR} height={goH} rx={3} fill={i === n - 1 ? C.hired : C.go} />
              {hr - goH > 0.5 ? <rect x={x(i)} y={y + goH} width={BAR} height={hr - goH} rx={3} fill={C.stop} /> : null}
              {/* The fee stage's split, as a slim strip beside its bar: paid, college promo, other promo. */}
              {parts.length
                ? parts.map((p) => {
                    const ph = (p.ids.length / Math.max(1, s.reached.length)) * hr;
                    const r = <rect key={p.key} x={x(i) + BAR + 4} y={py} width={6} height={Math.max(0, ph - 1)} fill={PART_FILL[p.key] ?? C.go} />;
                    py += ph;
                    return r;
                  })
                : null}
            </g>
          );
        })}
      </svg>

      {/* Footer row: who stopped at each stage, and the stage's own split. */}
      <ol className="mt-3 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => (
          <li key={s.key} className="min-w-0 space-y-2 pr-3">
            {s.waiting.length > 0 ? (
              <button type="button" onClick={() => open(`${s.label}: stopped here`, s.waiting)} className={cn(BTN, "block text-[0.8125rem] leading-snug", i === finding ? "font-semibold text-accent-300" : "text-accent-300/90")}>
                {fmt(s.waiting.length)} {i === n - 1 ? "without a proposal" : "stopped here"}
              </button>
            ) : (
              <p className="text-[0.8125rem] text-[#a9cbbd]">No one stopped</p>
            )}
            {s.waiting.length > 0 ? <FacePile faces={faces(s.waiting)} total={s.waiting.length} max={4} size="sm" ring="var(--admin-deep)" onOpen={() => open(`${s.label}: stopped here`, s.waiting)} label={`See the ${fmt(s.waiting.length)} who stopped at ${s.label}`} /> : null}
            <PartList parts={s.parts.length ? s.parts : s.waiting.length && s.waitingParts.length > 1 ? s.waitingParts.filter((p) => p.ids.length > 0) : []} total={s.parts.length ? s.reached.length : s.waiting.length} swatch={s.parts.length > 0} label={s.label} open={open} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function PartList({ parts, total, swatch, label, open }: { parts: JourneyPart[]; total: number; swatch: boolean; label: string; open: OpenIds }) {
  if (!parts.length) return null;
  return (
    <ul className="space-y-0.5">
      {parts.map((p) => (
        <li key={p.key}>
          <button type="button" onClick={() => open(`${label}: ${p.label}`, p.ids)} className={cn(BTN, "flex w-full flex-wrap items-baseline gap-x-1.5 py-0.5 text-xs text-[#cfe6db] hover:text-white")}>
            {swatch ? <span aria-hidden className="inline-block size-2 shrink-0 translate-y-px rounded-[2px]" style={{ background: PART_FILL[p.key] ?? C.go }} /> : null}
            <span>{p.label}</span>
            <span className="whitespace-nowrap tabular-nums">
              <span className="font-semibold text-[#f2faf6]">{fmt(p.ids.length)}</span> <span className="text-[#a9cbbd]">{pctOf(p.ids.length, total)}%</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ── One offer lane ─────────────────────────────────────────────────────── */

const LANE_H = 120;

function Lane({ title, noun, lane, interviewed, open }: { title: string; noun: string; lane: JourneyLane; interviewed: number; open: OpenIds }) {
  const [ref, width] = useWidth<HTMLDivElement>(440);
  const r = lane.received.length;
  const accepted = [...lane.hired, ...lane.acceptedOnly];
  const k = LANE_H / Math.max(1, r);
  const h = (c: number) => (c > 0 ? Math.max(3, c * k) : 0);
  const x0 = 2;
  const x1 = Math.round(width * 0.42);
  const x2 = width - BAR - 2;
  // Received splits, top to bottom: accepted (hired first), awaiting reply, declined or expired.
  const segs = [
    { key: "acc", ids: accepted, fill: C.go },
    { key: "wait", ids: lane.awaiting, fill: C.stop },
    { key: "closed", ids: lane.closed, fill: C.closed },
  ];
  let a = 0;
  let b = 0;
  const gap = 4;
  const drawn = segs.map((s) => {
    const hh = h(s.ids.length);
    const out = { ...s, from: a, to: a + (s.ids.length * k), y: b, hh };
    a += s.ids.length * k;
    b += hh ? hh + gap : 0;
    return out;
  });
  const hh = h(lane.hired.length);
  const labelOf = (key: string) => (key === "wait" ? "Awaiting reply" : "Declined or expired");

  return (
    <section aria-label={`${title} lane`} className="min-w-0 rounded-2xl bg-white/[0.04] p-4 md:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-medium text-[#f2faf6]">{title}</h3>
        <p className="text-xs text-[#a9cbbd]">{interviewed ? `${pctOf(r, interviewed)}% of AI-interviewed got ${noun}` : "No AI interviews yet"}</p>
      </div>
      {r === 0 ? (
        <p className="mt-6 text-sm text-[#a9cbbd]">No student has received {noun} yet.</p>
      ) : (
        <div ref={ref} className="relative mt-4">
          <div className="grid grid-cols-[42%_1fr_auto] items-end gap-x-2">
            <Head label={`${title === "Internship" ? "Proposal" : "Offer"} received`} n={r} onOpen={() => open(`${title}: received`, lane.received)} />
            <Head label="Accepted" n={accepted.length} sub={`${pctOf(accepted.length, r)}% of received`} onOpen={() => open(`${title}: accepted`, accepted)} />
            <Head label={`Hired ${title === "Internship" ? "on internship" : "full time"}`} n={lane.hired.length} sub={`${pctOf(lane.hired.length, accepted.length)}% of accepted`} align="right" strong onOpen={() => open(`${title}: hired`, lane.hired)} />
          </div>
          <div className="relative mt-3" style={{ height: Math.max(LANE_H, b) + 4 }}>
            <svg aria-hidden width={width} height={Math.max(LANE_H, b) + 4} className="absolute inset-0 overflow-visible">
              {drawn.map((s) => (s.ids.length ? <path key={`r-${s.key}`} d={band(x0 + BAR, s.from, s.to, x1, s.y, s.y + s.hh)} fill={C.ribbon} /> : null))}
              {lane.hired.length ? <path d={band(x1 + BAR, 0, hh, x2, 0, hh)} fill={C.ribbon} /> : null}
              <rect x={x0} y={0} width={BAR} height={h(r)} rx={3} fill={C.go} />
              {drawn.map((s) => (s.ids.length ? <rect key={s.key} x={x1} y={s.y} width={BAR} height={s.hh} rx={3} fill={s.fill} /> : null))}
              {/* Inside the accepted segment, the hired part is marked so "accepted" and "hired" never read as the same people. */}
              {lane.hired.length ? <rect x={x1} y={0} width={BAR} height={hh} rx={3} fill={C.hired} /> : null}
              {lane.hired.length ? <rect x={x2} y={0} width={BAR} height={hh} rx={3} fill={C.hired} /> : null}
            </svg>
            {/* Labels for the parts that do not go on: beside their own segment, under the ribbon to hired. */}
            {drawn
              .filter((s) => s.key !== "acc")
              .map((s, i, list) => {
                const prev = list[i - 1];
                const want = s.y + Math.max(0, s.hh / 2 - 9);
                const y = prev ? Math.max(want, prev.y + Math.max(0, prev.hh / 2 - 9) + 20) : Math.max(want, hh + 6);
                return (
                  <button
                    key={s.key}
                    type="button"
                    disabled={s.ids.length === 0}
                    onClick={() => open(`${title}: ${labelOf(s.key).toLowerCase()}`, s.ids)}
                    className={cn(BTN, "absolute whitespace-nowrap text-xs disabled:cursor-default", s.key === "wait" ? "text-accent-300" : "text-[#a9cbbd]")}
                    style={{ left: x1 + BAR + 8, top: y }}
                  >
                    <span className="tabular-nums font-semibold">{fmt(s.ids.length)}</span> {labelOf(s.key).toLowerCase()}
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </section>
  );
}

function Head({ label, n, sub, align, strong, onOpen }: { label: string; n: number; sub?: string; align?: "right"; strong?: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-label={`${label}: ${fmt(n)}${sub ? `, ${sub}` : ""}. Open the list`} className={cn(BTN, "group min-w-0", align === "right" && "text-right")}>
      <span className="block text-xs leading-snug text-[#a9cbbd] group-hover:text-white">{label}</span>
      <span className={cn("block text-[1.375rem] font-semibold leading-tight tabular-nums", strong ? "text-[#7be0b0]" : "text-[#f2faf6]")}>{fmt(n)}</span>
      {sub ? <span className="block text-[0.6875rem] tabular-nums text-[#a9cbbd]">{sub}</span> : null}
    </button>
  );
}

/* ── Phone: the same numbers as a list ──────────────────────────────────── */

function PhoneList({ journey, open }: { journey: Journey; open: OpenIds }) {
  const top = journey.stages[0]?.reached.length || 1;
  const row = (key: string, label: string, ids: string[], base: number, fill: string, onOpen: () => void, note?: string) => (
    <li key={key}>
      <button type="button" onClick={onOpen} className={cn(BTN, "block w-full py-2")}>
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-[#e3f3eb]">{label}</span>
          <span className="text-base font-semibold tabular-nums text-[#f2faf6]">{fmt(ids.length)}</span>
        </span>
        <span aria-hidden className="mt-1.5 block h-2 overflow-hidden rounded-full bg-white/10">
          <span className="block h-full rounded-full" style={{ width: `${base ? (ids.length / base) * 100 : 0}%`, background: fill }} />
        </span>
        {note ? <span className="mt-1 block text-xs text-accent-300">{note}</span> : null}
      </button>
    </li>
  );
  const lane = (title: string, l: JourneyLane) => {
    const acc = [...l.hired, ...l.acceptedOnly];
    const r = l.received.length;
    return (
      <section key={title} className="rounded-2xl bg-white/[0.04] px-4 py-3">
        <h3 className="text-sm font-medium text-[#f2faf6]">{title}</h3>
        <ul>
          {row("rec", "Received", l.received, r, C.go, () => open(`${title}: received`, l.received))}
          {row("wait", "Awaiting reply", l.awaiting, r, C.stop, () => open(`${title}: awaiting reply`, l.awaiting))}
          {row("acc", "Accepted", acc, r, C.go, () => open(`${title}: accepted`, acc))}
          {row("hired", title === "Internship" ? "Hired on internship" : "Hired full time", l.hired, r, C.hired, () => open(`${title}: hired`, l.hired))}
          {l.closed.length ? row("closed", "Declined or expired", l.closed, r, C.closed, () => open(`${title}: declined or expired`, l.closed)) : null}
        </ul>
      </section>
    );
  };
  return (
    <div className="space-y-4 md:hidden">
      <ol>
        {journey.stages.map((s, i) => [
          row(s.key, s.label, s.reached, top, i === journey.stages.length - 1 ? C.hired : C.go, () => open(s.label, s.reached, s.waiting), s.waiting.length ? `${fmt(s.waiting.length)} ${i === journey.stages.length - 1 ? "without a proposal" : "stopped here"}` : undefined),
          s.parts.length ? (
            <li key={`${s.key}-parts`} className="pb-1">
              <PartList parts={s.parts} total={s.reached.length} swatch label={s.label} open={open} />
            </li>
          ) : null,
        ])}
      </ol>
      {lane("Internship", journey.internship)}
      {lane("Full-time", journey.fullTime)}
    </div>
  );
}

export function JourneyFlow({ journey, open, faces }: { journey: Journey; open: OpenIds; faces: (ids: string[]) => Face[] }) {
  const interviewed = journey.stages[journey.stages.length - 1]?.reached.length ?? 0;
  return (
    <>
      <PhoneList journey={journey} open={open} />
      <div className="hidden md:block">
        <Stages stages={journey.stages} open={open} faces={faces} />
        <p className="mt-8 text-sm text-[#a9cbbd]">
          From the {fmt(interviewed)} AI-interviewed, two lanes. A student can be in both. Each lane is drawn to its own scale.
        </p>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <Lane title="Internship" noun="a proposal" lane={journey.internship} interviewed={interviewed} open={open} />
          <Lane title="Full-time" noun="an offer" lane={journey.fullTime} interviewed={interviewed} open={open} />
        </div>
      </div>
    </>
  );
}
